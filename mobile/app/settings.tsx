import { X } from "lucide-react-native";
import { Page } from "@/components/Page";
import { About } from "@/components/settings/About";
import { AppearanceSection } from "@/components/settings/AppearanceSection";
import { DevicesSection } from "@/components/settings/DevicesSection";
import { LimitsSection } from "@/components/settings/LimitsSection";
import { PcSection } from "@/components/settings/PcSection";
import { Note, useUnreachable } from "@/components/settings/Section";
import { refreshSettings, useOpenSettings, useSettings } from "@/settings";

export default function PcAndSettings() {
  useOpenSettings();
  const unreachable = useUnreachable();
  const refreshing = useSettings((s) => s.refreshing) && !unreachable;
  return (
    <Page sheet title="PC and settings" icon={X} label="Close" refreshing={refreshing} onRefresh={() => void refreshSettings()}>
      <PcSection />
      <AppearanceSection />
      <LimitsSection />
      <DevicesSection />
      <Note>Providers and plugins are set up in Fabs Bot on your PC, where their sign-ins happen.</Note>
      <About />
    </Page>
  );
}
