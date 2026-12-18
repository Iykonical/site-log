import { Stack } from "expo-router";
import { ActivityIndicator } from "react-native";
import { AuthProvider, useAuth } from "../auth";
import { LocalDataProvider } from "../sync/local";
import { Centered, colors } from "../ui";

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootStack />
    </AuthProvider>
  );
}

// Which screens exist depends on whether someone is signed in; expo-router sends
// signed-out users to the login screen and signed-in users away from it.
function RootStack() {
  const auth = useAuth();
  if (auth.status === "loading") {
    return (
      <Centered>
        <ActivityIndicator color={colors.accent} />
      </Centered>
    );
  }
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
      {/* Signed out, the app opens on the welcome screen's "how will you use Site Log?" */}
      <Stack.Protected guard={signedIn} redirectTo={{ name: "welcome" }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="account" options={{ title: "Account" }} />
        <Stack.Screen name="firm" options={{ title: "Staff" }} />
        <Stack.Screen name="project/[id]/index" options={{ title: "" }} />
        <Stack.Screen name="project/[id]/entry" options={{ title: "New entry", presentation: "modal" }} />
        <Stack.Screen name="project/[id]/report" options={{ title: "Progress report" }} />
        <Stack.Screen name="project/[id]/stages" options={{ title: "Stages" }} />
        <Stack.Screen name="project/[id]/stage" options={{ title: "" }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ title: "" }} />
        <Stack.Screen name="signup" options={{ title: "Create account" }} />
        <Stack.Screen name="verify" options={{ title: "" }} />
        <Stack.Screen name="forgot" options={{ title: "Reset password" }} />
      </Stack.Protected>
    </Stack>
  );
  // Signed in: the screens read from the phone's database, which syncs in the background.
  return signedIn ? <LocalDataProvider>{stack}</LocalDataProvider> : stack;
}
