import { Check } from "lucide-react-native";
import { Pressable } from "react-native";
import { Group, Section } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { chooseTheme, useChosenTheme, useTheme, type Theme } from "@/theme";

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function AppearanceSection() {
  const { colors } = useTheme();
  const chosen = useChosenTheme((s) => s.theme);
  return (
    <Section title="Appearance">
      <Group>
        {THEMES.map(({ value, label }) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityState={{ selected: value === chosen }}
            onPress={() => chooseTheme(value)}
            className="flex-row items-center gap-3 px-4 py-3 active:bg-foreground/5"
          >
            <Text className="flex-1 text-base">{label}</Text>
            {value === chosen && <Check size={20} color={colors.foreground} />}
          </Pressable>
        ))}
      </Group>
    </Section>
  );
}
