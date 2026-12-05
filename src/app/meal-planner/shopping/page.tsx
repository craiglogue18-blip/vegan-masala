export const dynamic = "force-dynamic";
import type { Metadata } from "next";

import PlannerPage from "../PlannerPage";

export const metadata: Metadata = {
  title: "Weekly Vegan Shopping List",
  robots: { index: false, follow: true },
};

export default function ShoppingListPage() {
  return <PlannerPage view="shopping" />;
}
