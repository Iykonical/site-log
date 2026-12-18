import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { prefs } from "./prefs";

type Onboarding = { onboarded: boolean | null; finish: () => void };

const OnboardingContext = createContext<Onboarding>({ onboarded: null, finish: () => {} });

// Whether this phone has been through the feature carousel. Signed-out phones that have go
// straight to the welcome choices; null while it's being read.
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  useEffect(() => {
    prefs.getOnboarded().then(setOnboarded, () => setOnboarded(false));
  }, []);
  const finish = useCallback(() => {
    setOnboarded(true);
    void prefs.setOnboarded();
  }, []);
  return <OnboardingContext.Provider value={{ onboarded, finish }}>{children}</OnboardingContext.Provider>;
}

export const useOnboarding = () => useContext(OnboardingContext);
