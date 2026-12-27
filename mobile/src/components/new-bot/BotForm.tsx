import type { ReactNode, RefObject } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";
import { type blankBot, COLORS, SHAPES } from "../../../../shared/templates";
import { BotShape, shownColor } from "@/components/BotShape";
import { Input } from "@/components/ui/input";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

type BotDraft = typeof blankBot;

const COLOR_NAMES: Record<string, string> = {
  "#FF5A00": "Orange",
  "#FF9500": "Amber",
  "#FF2238": "Red",
  "#FF2E93": "Pink",
  "#7B3FF2": "Purple",
  "#1478FF": "Blue",
  "#00B39A": "Teal",
  "#00C060": "Green",
  "#8A5530": "Brown",
  "#7A7A7A": "Gray",
  "#111111": "Black",
};

const capitalized = (word: string) => word[0]!.toUpperCase() + word.slice(1);

type ChoiceProps = { label: string; selected: boolean; disabled: boolean; onPress(): void; className: string; children: ReactNode };

function Choice({ label, selected, disabled, onPress, className, children }: ChoiceProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn("size-11 items-center justify-center border-2", selected ? "border-foreground" : "border-transparent", disabled && "opacity-50", className)}
    >
      {children}
    </Pressable>
  );
}

type Props = { draft: BotDraft; input: RefObject<TextInputInstance | null>; disabled: boolean; onChange(draft: BotDraft): void; onSubmit(): void };

export function BotForm({ draft, input, disabled, onChange, onSubmit }: Props) {
  const { dark } = useTheme();
  return (
    <View className="items-center gap-5 px-6">
      <BotShape shape={draft.shape} color={draft.color} size={128} />
      <View className="max-w-[300px] flex-row flex-wrap justify-center gap-1.5">
        {COLORS.map((color) => (
          <Choice key={color} label={`${COLOR_NAMES[color] ?? color} color`} selected={draft.color === color} disabled={disabled} onPress={() => onChange({ ...draft, color })} className="rounded-full">
            <View className="size-8 rounded-full" style={{ backgroundColor: shownColor(color, dark) }} />
          </Choice>
        ))}
      </View>
      <View className="max-w-[260px] flex-row flex-wrap justify-center gap-1.5">
        {SHAPES.map((shape) => (
          <Choice key={shape} label={`${capitalized(shape)} shape`} selected={draft.shape === shape} disabled={disabled} onPress={() => onChange({ ...draft, shape })} className="rounded-xl">
            <BotShape shape={shape} color={draft.color} size={32} />
          </Choice>
        ))}
      </View>
      <Input
        ref={input}
        value={draft.name}
        editable={!disabled}
        onChangeText={(name) => onChange({ ...draft, name })}
        onSubmitEditing={onSubmit}
        placeholder="Name"
        accessibilityLabel="Name"
        testID="new-bot-name"
        autoCorrect={false}
        returnKeyType="go"
        className="h-auto min-h-12 rounded-[2rem] px-5 py-3"
      />
    </View>
  );
}
