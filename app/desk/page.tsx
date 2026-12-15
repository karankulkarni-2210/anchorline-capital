import { DeskPage } from "../../components/Views.tsx";
import { guard } from "../../src/web/guard.tsx";
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const denied = await guard("desk"); if (denied) return denied;
  const s = await searchParams;
  return <DeskPage base="" audience="private" trade={s.trade && /^\d+$/.test(s.trade) ? Number(s.trade) : null} q={s.q ?? ""} />;
}
