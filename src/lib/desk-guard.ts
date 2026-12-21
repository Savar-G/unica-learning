// External (Browsers / bfcache): bfcache-restored pages, already-open tabs, and direct client calls to Supabase Auth bypass Next.js middleware.

export const DESK_HOME = "/tutor";
export const DESK_OPENED = "desk-opened";
export const DESK_CHANNEL = "unica-desk";
export const DESK_HIDDEN = "data-desk-hidden";
// External (Browsers / bfcache): pre-paint inline script hides bfcache-restored parent pages until the server confirms no desk is open.
export const HIDE_ON_BACK = `try{if(performance.getEntriesByType("navigation")[0].type==="back_forward")document.documentElement.setAttribute("${DESK_HIDDEN}","")}catch(e){}`;

export interface DeskGuardDeps {
  deskOpen: () => Promise<boolean>;
  hide: () => void;
  show: () => void;
  toDesk: () => void;
}

export function createDeskGuard(d: DeskGuardDeps) {
  const open = async () => {
    try {
      return await d.deskOpen();
    } catch {
      return true;
    }
  };
  const leave = () => {
    d.hide();
    d.toDesk();
  };
  return {
    async pageShown(restored: boolean) {
      if (!restored) return;
      d.hide();
      if (await open()) d.toDesk();
      else d.show();
    },
    async visible() {
      if (await open()) leave();
    },
    message(data: unknown) {
      if (data === DESK_OPENED) leave();
    },
    async mayAct() {
      if (!(await open())) return true;
      leave();
      return false;
    },
  };
}
