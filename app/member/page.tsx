import { redirect } from "next/navigation";

type MemberPageProps = {
  searchParams: Promise<{ tab?: string | string[] }>;
};

export default async function MemberPage({ searchParams }: MemberPageProps) {
  const resolved = await searchParams;
  const rawTab = Array.isArray(resolved?.tab) ? resolved.tab[0] : resolved?.tab;
  const tab = String(rawTab || "").trim().toLowerCase();

  if (tab === "then-and-now") {
    redirect("/then-and-now");
  }
  if (tab === "then-and-now-2") {
    redirect("/then-and-now-2");
  }
  redirect("/dashboard");
}
