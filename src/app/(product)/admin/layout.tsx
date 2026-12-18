import { pageMetadata } from "@/lib/metadata";
import { DeskGuard } from "@/components/desk-guard";
import { HIDE_ON_BACK } from "@/lib/desk-guard";

export const metadata = pageMetadata({ path: "/admin", title: "Admin", description: "Admin area.", index: false });

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <><script dangerouslySetInnerHTML={{ __html: HIDE_ON_BACK }} />{children}<DeskGuard /></>;
}
