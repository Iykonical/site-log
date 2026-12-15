import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { ActivityIndicator } from "react-native";
import { AuthProvider, useAuth } from "../auth";
import { Centered, colors } from "../ui";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RootStack />
      </AuthProvider>
    </QueryClientProvider>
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

  return (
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
        <Stack.Screen name="project/[id]/new" options={{ title: "New entry", presentation: "modal" }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="signup" options={{ title: "Create account" }} />
      </Stack.Protected>
    </Stack>
  );
}
