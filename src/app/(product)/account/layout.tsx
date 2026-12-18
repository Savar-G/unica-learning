import { CustomerActivityVisits } from "@/components/customer-activity-visits";
import { DeskGuard } from "@/components/desk-guard";
import { HIDE_ON_BACK } from "@/lib/desk-guard";

export default function AccountLayout({ children }: LayoutProps<"/account">) {
  return <><script dangerouslySetInnerHTML={{ __html: HIDE_ON_BACK }} />{children}<CustomerActivityVisits /><DeskGuard /></>;
}
