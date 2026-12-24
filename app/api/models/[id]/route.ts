import { api } from "@/lib/api";
import { deleteModel } from "@/lib/models";

export const DELETE = api((_req, { id }) => deleteModel(id));
