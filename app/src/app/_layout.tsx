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
        headerStyle: { backgroundColor: colors.card },
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="index" options={{ title: "Projects" }} />
        <Stack.Screen name="project/[id]/index" options={{ title: "" }} />
        <Stack.Screen name="project/[id]/entry" options={{ title: "New entry", presentation: "modal" }} />
        <Stack.Screen name="project/[id]/report" options={{ title: "Progress report" }} />
        <Stack.Screen name="project/[id]/stages" options={{ title: "Stages" }} />
        <Stack.Screen name="project/[id]/stage" options={{ title: "" }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="signup" options={{ title: "Create account" }} />
      </Stack.Protected>
    </Stack>
  );
  // Signed in: the screens read from the phone's database, which syncs in the background.
  return signedIn ? <LocalDataProvider>{stack}</LocalDataProvider> : stack;
}
