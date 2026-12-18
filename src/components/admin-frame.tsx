import "server-only";
import { Suspense, type ReactNode } from "react";
import { AdminPage } from "@/components/admin";
import { AdminPending } from "@/components/admin-pending";
import { AdminShell } from "@/components/admin-shell";
import { loadAdminBadges } from "@/lib/admin-badges";
import { TESTS_SHOWING_NOTE } from "@/lib/admin-test-families";
import { showTestFamilies } from "@/lib/admin-test-families-server";

export async function AdminFrame({ email, title, lead, actions, children, wide = false, testNote }: {
  email: string; title: ReactNode; lead?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean; testNote?: boolean | ReactNode;
}) {
  const showTests = await showTestFamilies();
  const badges = loadAdminBadges();
  return (
    <div className={`look-root adm-root${wide ? " is-wide" : ""}`} data-look="warm">
      <AdminShell email={email} showTests={showTests} badges={badges} pending={<Suspense fallback={null}><AdminPending /></Suspense>}>
        <AdminPage title={title} lead={lead} actions={actions} wide={wide} note={testNote ? (testNote === true ? TESTS_SHOWING_NOTE : testNote) : null}>
          {children}
        </AdminPage>
      </AdminShell>
    </div>
  );
}

