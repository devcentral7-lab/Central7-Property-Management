import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";

export default async function IkmanDecisionsPage() {
  await requireProfile();
  redirect("/app/my-requests?tab=ikman");
}
