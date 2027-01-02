"use client";

import Link from "next/link";
import { STORY_PRESETS } from "../lib/story-presets";
import { useUiLang } from "../lib/use-ui-lang";
import { Icon, type IconName } from "./ui-icon";

export function NewProjectChooser() {
  const isEn = useUiLang() === "en";

  const choices: Array<{
    key: string;
    href: string;
    accent: "purple" | "blue" | "orange";
    icon: IconName;
    label: string;
  }> = [
    ...Object.values(STORY_PRESETS).map((preset) => ({
      key: preset.id,
      href: `/projects/new/${preset.id}`,
      accent: preset.accent,
      icon: (preset.id === "audio-story" ? "play" : preset.id === "ai-drama" ? "scene" : "spark") as IconName,
      label: preset.id === "ai-drama" ? (isEn ? "AI Drama" : "Phim AI") : preset.label,
    })),
    {
      key: "motion-video",
      href: "/motion-video?new=1",
      accent: "purple",
      icon: "motion",
      label: "Motion Video",
    },
    {
      key: "doc-studio",
      href: "/doc-studio?new=1",
      accent: "blue",
      icon: "layers",
      label: isEn ? "2D & 3D Studio" : "Studio 2D / 3D",
    },
  ];

  return <>
    <section className="page-heading">
      <div><h1>{isEn ? "New project" : "Tạo dự án mới"}</h1></div>
    </section>
    <section className="create-project-choice-grid" aria-label={isEn ? "Choose project type" : "Chọn loại dự án"}>
      {choices.map((item, index) => (
        <Link key={item.key} className={`create-project-choice panel-card ${item.accent}`} href={item.href}>
          <span className="create-project-choice-index">0{index + 1}</span>
          <span className={`preset-glyph large ${item.accent}`}><Icon name={item.icon} size={22} /></span>
          <h2>{item.label}</h2>
          <span className="create-project-choice-footer">
            {isEn ? "Create" : "Tạo"}
            <Icon name="arrow" size={15} />
          </span>
        </Link>
      ))}
    </section>
  </>;
}
