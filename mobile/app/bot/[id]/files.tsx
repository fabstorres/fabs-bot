import { DeskPage } from "@/components/desk/DeskPage";
import { FilesSection } from "@/components/desk/FilesSection";

export default function FilesPage() {
  return <DeskPage title="Files">{(_, desk) => <FilesSection desk={desk} />}</DeskPage>;
}
