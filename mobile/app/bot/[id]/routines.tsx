import { DeskPage } from "@/components/desk/DeskPage";
import { RoutinesSection } from "@/components/desk/RoutinesSection";

export default function RoutinesPage() {
  return <DeskPage title="Routines">{(bot, desk) => <RoutinesSection bot={bot} desk={desk} />}</DeskPage>;
}
