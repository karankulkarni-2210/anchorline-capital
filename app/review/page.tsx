import { DeskPage } from "../../components/Views.tsx";
export const dynamic = "force-dynamic";
// Assessor entry: public, read-only, sanitized pilot evidence. No write controls, mail bodies or identities.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await searchParams;
  return <DeskPage base="/review" audience="assessor" trade={s.trade && /^\d+$/.test(s.trade) ? Number(s.trade) : null} q={s.q ?? ""} />;
}
