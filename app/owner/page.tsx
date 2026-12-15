import { OwnerPage } from "../../components/Views.tsx";
import { guard } from "../../src/web/guard.tsx";
export const dynamic = "force-dynamic";
export default async function Page() { const denied = await guard("owner"); if (denied) return denied; return <OwnerPage base="" audience="private" />; }
