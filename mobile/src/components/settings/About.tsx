import Constants from "expo-constants";
import { View } from "react-native";
import { BotShape } from "@/components/BotShape";
import { Text } from "@/components/ui/text";

function appVersion() {
  const app = Constants.expoConfig;
  const build = app?.ios?.buildNumber;
  return build ? `${app?.version} (${build})` : app?.version;
}

export function About() {
  const version = appVersion() ?? "unknown";
  return (
    <View accessible accessibilityLabel={`App version ${version}`} className="items-center gap-1 pt-6">
      <BotShape shape="blob" color="#1478FF" size={56} />
      <Text className="mt-3 text-xl font-semibold">Fabs Bot</Text>
      <Text className="text-[15px] text-muted-foreground">{version}</Text>
    </View>
  );
}
