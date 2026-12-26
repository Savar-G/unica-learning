import Link from "next/link";
import type { ChildView } from "@/lib/parent-view";

export function DeskButton({ child, pinSet }: { child: Pick<ChildView, "id" | "firstName" | "currentWorkbook">; pinSet: boolean | null }) {
  if (!child.currentWorkbook) return null;
  if (pinSet === false) return <Link prefetch={false} className="pd-desk" href="/account/pin?desk=1">Set your PIN</Link>;
  return (
    <form className="pd-desk-form" method="post" action="/api/desk/open">
      <input type="hidden" name="child" value={child.id} />
      <button type="submit" className="pd-desk">Open {child.firstName}&apos;s desk</button>
    </form>
  );
}
