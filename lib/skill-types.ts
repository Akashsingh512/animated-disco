import { z } from "zod";

/** Front-matter schema for files in /skills. Add a new .md file to add a style. */
export const SkillDefaultsSchema = z.object({
  aspect: z.enum(["9:16", "1:1", "16:9", "original"]).default("9:16"),
  targetSeconds: z.number().positive().max(300).default(30),
  captionStyle: z.enum(["bold-center", "bottom-subtitle", "none"]).default("bold-center"),
  uppercaseCaptions: z.boolean().default(false),
  removeSilences: z.boolean().default(true),
  musicVolume: z.number().min(0).max(1).default(0.12),
  logoPosition: z.enum(["top-right", "top-left", "bottom-right", "bottom-left"]).default("top-right"),
});

export const SkillMetaSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  description: z.string().default(""),
  defaults: SkillDefaultsSchema.default(SkillDefaultsSchema.parse({})),
});

export type SkillDefaults = z.infer<typeof SkillDefaultsSchema>;
export type SkillMeta = z.infer<typeof SkillMetaSchema>;
export interface Skill extends SkillMeta {
  instructions: string; // markdown body — sent to Claude in Low-cost mode
}
