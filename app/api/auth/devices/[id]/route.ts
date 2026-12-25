import { api } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { dropSessions } from "@/lib/sessions";

/** Signs one device out. */
export const DELETE = api((_req, { id }) => {
  if (!dropSessions((s) => s.id === id)) throw new ApiError(404, "This device is already signed out.");
});
