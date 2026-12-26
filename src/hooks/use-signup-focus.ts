import { useEffect, useRef } from "react";

export function useSignupFocus(step: "form" | "code", proved: string | null) {
  const form = useRef<HTMLFormElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === "code") codeInput.current?.focus();
    else if (proved) form.current?.querySelector<HTMLInputElement>("#a-password")?.focus();
  }, [step, proved]);

  return { form, codeInput };
}
