import { Stack } from "expo-router";
import { setStatusBarStyle } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "../auth";
import { Intro } from "../intro";
import { OnboardingProvider, useOnboarding } from "../lib/onboarding";
import { LocalDataProvider } from "../sync/local";
import { IS_WEB } from "../lib/config";
import { registerForPush, usePushNavigation } from "../push";
import { colors } from "../ui";

// The logo screen stays at least this long, so it reads as an opening, not a flicker.
const INTRO_MS = 1400;

export default function RootLayout() {
  return (
    <AuthProvider>
      <OnboardingProvider>
        <RootStack />
      </OnboardingProvider>
    </AuthProvider>
  );
}

// Which screens exist depends on whether someone is signed in; expo-router sends
// signed-out users to the login screen and signed-in users away from it.
function RootStack() {
  const auth = useAuth();
  const { onboarded } = useOnboarding();
  const [introShown, setIntroShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setIntroShown(true), INTRO_MS);
    return () => clearTimeout(t);
  }, []);
  const opening = auth.status === "loading" || onboarded === null || !introShown;
  const userId = auth.status === "signedIn" ? auth.user.id : null;
  // Once signed in (each launch too): tell the server where to send notifications.
  useEffect(() => {
    if (userId) void registerForPush();
  }, [userId]);
  usePushNavigation(userId !== null && !opening);
  // Dark clock and battery on the light screens once the logo screen is gone. The app has no
  // dark design, so app.json pins it to light mode; the home screen's dark header sets its own.
  useEffect(() => {
    if (!opening) setStatusBarStyle("dark");
  }, [opening]);
  // The logo screen covers checking the saved sign-in, which happens on every launch.
  if (opening) return <Intro />;
  const signedIn = auth.status === "signedIn";

  const stack = (
    <Stack
      screenOptions={{
        headerTintColor: colors.text,
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: "700" },
        headerBackButtonDisplayMode: "minimal",
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      {/* Signed out: the feature carousel the first time on this phone, then the welcome
          screen's "how will you use Site Log?". The office web app skips the carousel,
          which is about logging on site. */}
      <Stack.Protected guard={signedIn} redirectTo={{ name: onboarded || IS_WEB ? "welcome" : "onboarding" }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="account" options={{ title: "Account" }} />
        <Stack.Screen name="firm" options={{ title: "Staff" }} />
        <Stack.Screen name="plan" options={{ title: "Plans" }} />
        <Stack.Screen name="delete-account" options={{ title: "Delete account" }} />
        <Stack.Screen name="project/[id]/index" options={{ title: "" }} />
        <Stack.Screen name="project/[id]/entry" options={{ title: "New entry", presentation: "modal" }} />
        <Stack.Screen name="project/[id]/report" options={{ title: "Progress report" }} />
        <Stack.Screen name="project/[id]/stages" options={{ title: "Stages" }} />
        <Stack.Screen name="project/[id]/stage" options={{ title: "" }} />
        <Stack.Screen name="project/[id]/queries" options={{ title: "Queries" }} />
        <Stack.Screen name="project/[id]/query" options={{ title: "Query" }} />
        <Stack.Screen name="project/[id]/snags" options={{ title: "Snags" }} />
        <Stack.Screen name="project/[id]/materials" options={{ title: "Materials" }} />
        <Stack.Screen name="add-code" options={{ title: "Add a project" }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ title: "" }} />
        <Stack.Screen name="signup" options={{ title: "Create account" }} />
        <Stack.Screen name="client-code" options={{ title: "I'm a client" }} />
        <Stack.Screen name="verify" options={{ title: "" }} />
        <Stack.Screen name="forgot" options={{ title: "Reset password" }} />
      </Stack.Protected>
    </Stack>
  );
  // Signed in: the screens read from the phone's database, which syncs in the background.
  return signedIn ? <LocalDataProvider>{stack}</LocalDataProvider> : stack;
}
