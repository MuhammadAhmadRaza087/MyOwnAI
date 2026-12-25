import { Mark } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div>
        <Mark className="mx-auto size-12" />
        <h1 className="mt-4 text-xl font-semibold tracking-tight">This link does not work</h1>
        <p className="mt-1 text-muted">The chat is no longer shared, or the link is not complete.</p>
      </div>
    </main>
  );
}
