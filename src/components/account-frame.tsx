import { ParentPage, type ParentPageProps } from "@/components/parent-ui";
import { SupportPage } from "@/components/support-page";
import "./account-pages.css";

export function AccountFrame(props: ParentPageProps) {
  return <SupportPage label="" title="" framed><ParentPage {...props} /></SupportPage>;
}
