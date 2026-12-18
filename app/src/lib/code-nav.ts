import { router } from "expo-router";
import type { Challenge } from "./types";

// Opens the screen where the emailed code is entered.
export function goToCode(challenge: Challenge) {
  router.push({
    pathname: "/verify",
    params: { id: challenge.id, email: challenge.email, purpose: challenge.purpose },
  });
}
