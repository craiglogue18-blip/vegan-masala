export const dynamic = "force-dynamic";
import type { Metadata } from "next";

import PlannerPage from "../PlannerPage";

export const metadata: Metadata = {
  title: "Build a Vegan Meal Plan",
  robots: { index: false, follow: true },
};

export default function BuildMealPlanPage() {
  return <PlannerPage view="build" />;
}
