import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const gitSettings = defineSettings({
  id: "git",
  scope: "host",
  version: 1,
  schema: z.object({
    autoFetch: z.boolean().default(true),
    intervalMinutes: z.number().int().min(1).max(1440).default(5),
    /** How Pull and Sync combine your commits with incoming ones. */
    integrate: z.enum(["merge", "rebase"]).default("merge"),
    /** Writes a commit message when the dropdown opens, without pressing Generate. */
    autoMessage: z.boolean().default(true),
    /** Writes commit messages. Null follows Paseo's own choice, and a null model the provider's. */
    messageModel: z
      .object({ provider: z.string().min(1), model: z.string().min(1).nullable() })
      .nullable()
      .default(null),
  }),
});
