import { toast } from "sonner";
import type { Routine } from "../../shared/types";
import { api } from "./api";

export const runRoutine = ({ id, name }: Routine, reload: () => void) =>
  api.post(`/api/routines/${id}/run`).catch((e: Error) => {
    toast.error(`Couldn't run ${name}`, { description: e.message });
    reload();
  });
