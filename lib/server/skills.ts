import "server-only";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import { SkillMetaSchema, type Skill } from "../skill-types";

const SKILLS_DIR = path.join(process.cwd(), "skills");

/** Reads every skills/*.md file at request time — no code change needed to add one. */
export async function loadSkills(): Promise<Skill[]> {
  const files = (await readdir(SKILLS_DIR)).filter((f) => f.endsWith(".md")).sort();
  const skills: Skill[] = [];
  for (const f of files) {
    try {
      const { data, content } = matter(await readFile(path.join(SKILLS_DIR, f), "utf8"));
      const meta = SkillMetaSchema.parse({ id: f.replace(/\.md$/, ""), ...data });
      skills.push({ ...meta, instructions: content.trim() });
    } catch (err) {
      console.error(`[skills] ignoring invalid skill file ${f}:`, err);
    }
  }
  return skills;
}

export async function getSkill(id: string): Promise<Skill | undefined> {
  return (await loadSkills()).find((s) => s.id === id);
}
