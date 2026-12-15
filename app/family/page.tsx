import { FamilyPage } from "../../components/Views.tsx";
import { guard } from "../../src/web/guard.tsx";
export const dynamic = "force-dynamic";
export default async function Page() { const denied = await guard("family"); if (denied) return denied; return <FamilyPage base="" audience="private" />; }
