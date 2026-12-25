#!/usr/bin/env bash
# MyOwnAI installer for Linux and macOS. Safe to run again: it keeps your settings, chats and models.
set -euo pipefail

# Used when the script runs outside the project folder. A fork can set MYOWNAI_REPO.
REPO_URL="${MYOWNAI_REPO:-https://github.com/MuhammadAhmadRaza087/MyOwnAI.git}"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }
# Read from the terminal, because stdin is the script itself when it is piped into bash.
ask()  { local a; read -r -p "$1" a </dev/tty || fail "This installer needs a terminal to ask questions."; printf '%s' "$a"; }
# The same for secrets: every character shows as *, so you can see that a paste arrived.
# With a pattern as $2 it reads on until a line holds a match, because copied text often starts with an empty line.
# Anything pasted a second time is thrown away, or the terminal would print it later.
ask_secret() (
  old="$(stty -g </dev/tty 2>/dev/null)" || fail "This installer needs a terminal to ask questions."
  trap 'stty "$old" </dev/tty' EXIT
  exec 3</dev/tty
  stty -echo -icanon min 1 time 0 <&3
  a=
  printf '%s' "$1" >/dev/tty
  while :; do
    IFS= read -r -s -n 1 -u 3 c || fail "This installer needs a terminal to ask questions."
    case "$c" in
      '') # Enter
        if [ -z "${2:-}" ]; then
          # Text pasted with an empty first line is still on its way.
          if [ -n "$a" ] || ! IFS= read -r -s -n 1 -t 1 -u 3 c; then break; fi
          [ -z "$c" ] || { a="$c"; printf '*' >/dev/tty; }
          continue
        fi
        m="$(printf '%s' "$a" | grep -oE "$2" | head -n 1 || true)"
        if [ -n "$m" ]; then a="$m"; break; fi
        [ -z "$a" ] || printf '\nThat is not a full token. Paste it again: ' >/dev/tty
        a= ;;
      $'\177'|$'\b') [ -z "$a" ] || { a="${a%?}"; printf '\b \b' >/dev/tty; } ;;
      $'\025') while [ -n "$a" ]; do a="${a%?}"; printf '\b \b' >/dev/tty; done ;; # Ctrl+U clears the line
      $'\033') # Arrow keys and the like are not part of a password.
        if IFS= read -r -s -n 1 -t 1 -u 3 c && [ "$c" = '[' ]; then
          while IFS= read -r -s -n 1 -t 1 -u 3 c; do case "$c" in [A-Za-z~]) break ;; esac; done
        fi ;;
      *) a="$a$c"; printf '*' >/dev/tty ;;
    esac
  done
  stty min 0 time 3 <&3; cat <&3 >/dev/null 2>&1 || true
  echo >/dev/tty; printf '%s' "$a"
)

[ "$(uname -s)" = Linux ] && LINUX=1 || LINUX=
SUDO=; [ "$(id -u)" -eq 0 ] || SUDO=sudo

cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null || true
if ! grep -qs '"name": "myownai"' package.json; then
  [ -n "$REPO_URL" ] || fail "Run this from inside the project folder: ./install.sh"
  command -v git >/dev/null || fail "Install git first."
  cd "$HOME"
  [ -d myownai ] || git clone --depth 1 "$REPO_URL" myownai
  cd myownai
fi

# --- Docker ---
if ! command -v docker >/dev/null; then
  [ -n "$LINUX" ] || fail "Install Docker Desktop from https://docker.com, start it, then run this again."
  [ "$(ask 'Docker is needed. Install it now from get.docker.com? [Y/n] ')" != n ] || fail "Docker is required."
  curl -fsSL https://get.docker.com | $SUDO sh
fi
DOCKER=docker
docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
$DOCKER info >/dev/null 2>&1 || fail "Docker is installed but not running. Start it and run this again."
$DOCKER compose version >/dev/null 2>&1 || fail "Docker Compose is missing. Install the docker-compose-plugin package."

# Try an empty build before any question. Docker cannot build when its data folder was deleted while it was running.
try_build() { printf 'FROM scratch\nLABEL check=1\n' | $DOCKER build --no-cache --output type=cacheonly - 2>&1 || true; }
if [ -n "$LINUX" ] && try_build | grep -q '/var/lib/containerd.*no such file or directory'; then
  say "Docker lost its data folder. Restarting Docker to repair it."
  $SUDO systemctl restart containerd docker || fail "Docker could not be restarted. Restart this machine, then run this again."
  if try_build | grep -q 'no such file or directory'; then fail "Docker is still broken. Restart this machine, then run this again."; fi
fi

# --- Settings ---
get_env() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 || true; }
MODE=; PASSWORD=; NEW_ENV=
is_ip() { printf '%s' "$1" | grep -Eq '^[0-9]+(\.[0-9]+){3}$'; }
# Certificates exist only for addresses that the whole internet can reach.
public_ip() {
  is_ip "$1" || return 1
  local a b c d n
  IFS=. read -r a b c d <<< "$1"
  for n in "$a" "$b" "$c" "$d"; do
    case "$n" in 0?*|????*) return 1 ;; esac
    [ "$n" -le 255 ] || return 1
  done
  case "$1" in 0.*|10.*|127.*|169.254.*|192.168.*) return 1 ;; esac
  if [ "$a" = 172 ] && [ "$b" -ge 16 ] && [ "$b" -le 31 ]; then return 1; fi
  if [ "$a" = 100 ] && [ "$b" -ge 64 ] && [ "$b" -le 127 ]; then return 1; fi
  [ "$a" -lt 224 ]
}
# A cloud server often does not know its own public address, so ask a site that sees it.
find_ip() {
  local site ip
  for site in https://checkip.amazonaws.com https://api.ipify.org; do
    ip="$(curl -4 -fsS --max-time 10 "$site" 2>/dev/null | tr -d '[:space:]' || true)"
    if public_ip "$ip"; then printf '%s' "$ip"; return; fi
  done
}
clean_address() { printf '%s' "$1" | tr 'A-Z' 'a-z' | tr -d '[:space:]' | sed 's#^https\{0,1\}://##; s#/.*##'; }
is_name() { printf '%s' "$1" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z][a-z0-9-]*[a-z0-9]$'; }
# Sets DOMAIN to a name or to a public IP address.
ask_address() {
  local how
  say "Which address should open the app?"
  echo "  1) A free DuckDNS name     https://yourname.duckdns.org   needs a free account at https://www.duckdns.org"
  echo "  2) My own domain           https://chat.example.com       must already point to this server"
  echo "  3) The server's IP address https://203.0.113.10           no account and no name needed"
  while :; do
    how="$(ask 'Choose 1, 2 or 3: ')"; how="$(clean_address "$how")"
    case "$how" in
      1|2|3) break ;;
      # An address typed here is an answer too.
      *.*) if is_name "$how" || public_ip "$how"; then DOMAIN="$how"; return; fi ;;
    esac
    echo "Please choose 1, 2 or 3."
  done
  if [ "$how" = 3 ]; then
    DOMAIN="$(find_ip)"
    if [ -n "$DOMAIN" ]; then echo "Using the IP address $DOMAIN"; return; fi
    echo "The IP address of this server could not be found."
  fi
  while :; do
    case "$how" in
      1) DOMAIN="$(ask 'Your DuckDNS name (for example myname.duckdns.org): ')"; DOMAIN="$(clean_address "$DOMAIN")"
         case "$DOMAIN" in ''|*.*) ;; *) DOMAIN="$DOMAIN.duckdns.org" ;; esac
         case "$DOMAIN" in *.duckdns.org) if is_name "$DOMAIN"; then return; fi ;; esac
         echo "That is not a DuckDNS name. It looks like myname.duckdns.org." ;;
      2) DOMAIN="$(ask 'Your domain (for example chat.example.com): ')"; DOMAIN="$(clean_address "$DOMAIN")"
         if is_name "$DOMAIN"; then return; fi
         echo "That is not a valid domain. It looks like chat.example.com." ;;
      3) DOMAIN="$(ask 'Type the public IP address that your cloud provider shows: ')"; DOMAIN="$(clean_address "$DOMAIN")"
         if public_ip "$DOMAIN"; then return; fi
         echo "That is not a public IP address." ;;
    esac
  done
}
# The installer cannot change the firewall of the cloud provider.
port_rules() {
  echo "  In the Oracle console: Networking > Virtual cloud networks > your VCN > Security Lists > Default"
  echo "  Add ingress rules: source 0.0.0.0/0, protocol TCP, destination ports 80 and 443"
}
ask_password() {
  while :; do
    PASSWORD="$(ask_secret 'Choose a password, 10 characters or more. It shows as * (Enter makes one for you): ')"
    if [ -z "$PASSWORD" ]; then PASSWORD="$(od -An -N9 -tx1 /dev/urandom | tr -d ' \n')"; echo "Your password: $PASSWORD"; break; fi
    if [ "${#PASSWORD}" -lt 10 ]; then echo "That is too short."; continue; fi
    [ "$(ask_secret 'Type it again: ')" = "$PASSWORD" ] && break
    echo "Those two were not the same."
  done
}
# Docker finds the chats and models by the project name. An install from before the new name must go on using the old one.
if [ -f .env ] && [ -z "$(get_env COMPOSE_PROJECT_NAME)" ] && $DOCKER volume inspect my-own-llm_data >/dev/null 2>&1; then
  printf '\nCOMPOSE_PROJECT_NAME=my-own-llm\n' >> .env
fi
if [ -f .env ]; then
  say "Keeping the settings in your .env file."
  [ -n "$(get_env DOMAIN)" ] && MODE=server || MODE=local
  # A .env file can be there before the app is, for example a copy of .env.example. Then there is no password yet.
  PROJECT="$(get_env COMPOSE_PROJECT_NAME)"
  $DOCKER volume inspect "${PROJECT:-myownai}_data" >/dev/null 2>&1 || ask_password
else
  NEW_ENV=1
  say "Where is this running?"
  echo "  1) My own computer    opens at http://localhost:3000"
  echo "  2) A cloud server     opens at https://yourname.duckdns.org or https://your-ip-address (Oracle, any VPS)"
  case "$(ask 'Choose 1 or 2: ')" in
    1) MODE=local ;;
    2) MODE=server ;;
    *) fail "Please choose 1 or 2." ;;
  esac

  ask_password

  DOMAIN=; DUCK_TOKEN=
  if [ "$MODE" = server ]; then
    ask_address
    case "$DOMAIN" in *.duckdns.org)
      # Without the token the name keeps pointing at whatever computer created it.
      DUCK_TOKEN="$(ask_secret 'Paste your DuckDNS token and press Enter. It shows as *: ' '[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}')"
      echo "Token received." ;;
    esac
    say "Ports 80 and 443 must also be open at your cloud provider"
    port_rules
    echo "Not done yet? Do it in your browser now, while the app is being built."
  fi

  umask 077
  {
    echo "APP_PORT=3000"
    echo "AUTO_DOWNLOAD_MODEL=qwen3.5-4b"
    if [ "$MODE" = server ]; then
      echo "DOMAIN=$DOMAIN"
      echo "COMPOSE_FILE=docker-compose.yml:docker-compose.server.yml"
      [ -z "$DUCK_TOKEN" ] || echo "DUCKDNS_TOKEN=$DUCK_TOKEN"
    fi
  } > .env
  umask 022
fi

# --- Server: address and firewall ---
if [ "$MODE" = server ]; then
  DOMAIN="$(get_env DOMAIN)"; DUCK_TOKEN="$(get_env DUCKDNS_TOKEN)"
  case "$DOMAIN" in *.duckdns.org) ;; *) DUCK_TOKEN= ;; esac
  if is_ip "$DOMAIN"; then
    IP=; [ -n "$NEW_ENV" ] || IP="$(find_ip)"
    # Some providers give a server a new address after it was switched off.
    if [ -n "$IP" ] && [ "$IP" != "$DOMAIN" ] && [ "$(ask "This server's address looks like $IP now, not $DOMAIN. Use $IP? [Y/n] ")" != n ]; then
      SETTINGS="$(sed "s/^DOMAIN=.*/DOMAIN=$IP/" .env)"
      printf '%s\n' "$SETTINGS" > .env
      DOMAIN="$IP"
    fi
    # Older copies of Caddy cannot get a certificate for an IP address.
    $DOCKER compose pull -q caddy || true
  fi
  if [ -n "$DUCK_TOKEN" ]; then
    say "Pointing $DOMAIN at this server"
    # The token goes in through stdin so it does not show up in the process list.
    R="$(printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&ip="\n' "${DOMAIN%.duckdns.org}" "$DUCK_TOKEN" | curl -fsS --max-time 30 -K - || true)"
    [ "$R" = OK ] || fail "DuckDNS refused the update. Check the name and token in .env, then run this again."
  fi
  if [ -n "$LINUX" ]; then
    say "Opening ports 80 and 443 on this machine"
    if command -v firewall-cmd >/dev/null && $SUDO firewall-cmd --state >/dev/null 2>&1; then
      $SUDO firewall-cmd -q --permanent --add-service=http --add-service=https
      $SUDO firewall-cmd -q --reload
    elif command -v ufw >/dev/null && $SUDO ufw status | grep -q 'Status: active'; then
      $SUDO ufw allow 80/tcp >/dev/null; $SUDO ufw allow 443 >/dev/null
    elif command -v iptables >/dev/null; then
      # Oracle's Ubuntu images reject everything except SSH, so go in above that rule.
      ADDED=
      for RULE in "tcp 80" "tcp 443" "udp 443"; do
        set -- $RULE
        $SUDO iptables -C INPUT -p "$1" --dport "$2" -j ACCEPT 2>/dev/null && continue
        $SUDO iptables -I INPUT 1 -p "$1" --dport "$2" -j ACCEPT
        ADDED=1
      done
      if [ -n "$ADDED" ] && command -v netfilter-persistent >/dev/null; then $SUDO netfilter-persistent save >/dev/null 2>&1 || true; fi
    fi
  fi
fi

# --- Start ---
say "Building and starting. The first time takes several minutes."
$DOCKER compose build || {
  # Forget the new settings, or the next run would skip the password question.
  [ -z "$NEW_ENV" ] || rm -f .env
  fail "Docker could not build the app. The messages above say why. Fix that, then run this again."
}
if [ -n "$PASSWORD" ]; then
  # Goes in through stdin and is saved only as a hash. It never touches .env or the process list.
  printf '%s\n' "$PASSWORD" | $DOCKER compose run --rm -T --no-deps app node scripts/set-password.mjs || {
    [ -z "$NEW_ENV" ] || { rm -f .env; fail "The password could not be saved. Run this again."; }
    fail "The password could not be saved. Set it with: $DOCKER compose run --rm --no-deps app node scripts/set-password.mjs"
  }
  PASSWORD=
fi
$DOCKER compose up -d

PORT="$(get_env APP_PORT)"; PORT="${PORT:-3000}"
printf 'Waiting for the app'
for _ in $(seq 1 60); do
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then OK=1; break; fi
  printf '.'; sleep 2
done
echo
[ -n "${OK:-}" ] || fail "The app did not start. See why with: $DOCKER compose logs app"

if [ "$MODE" = server ]; then
  URL="https://$DOMAIN"
  printf 'Checking %s' "$URL"
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 5 "$URL/api/health" >/dev/null 2>&1; then LIVE=1; break; fi
    printf '.'; sleep 3
  done
  echo
  if [ -z "${LIVE:-}" ]; then
    say "The app is running, but $URL does not answer yet."
    echo "Most often the cloud firewall is still closed:"
    port_rules
    ! is_ip "$DOMAIN" || echo "Keep port 80 open: the certificate for an IP address is renewed every few days."
    echo "Caddy keeps trying on its own. Its log: $DOCKER compose logs caddy"
    exit 0
  fi
else
  URL="http://localhost:$PORT"
fi
say "Ready: $URL"
echo "The first model is downloading in the background. The page shows its progress."
