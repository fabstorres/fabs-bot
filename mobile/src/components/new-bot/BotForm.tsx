import type { ReactNode, RefObject } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";
import { COLORS, SHAPES } from "../../../../shared/templates";
import type { Bot } from "../../../../shared/types";
import { BotShape, shownColor } from "@/components/BotShape";
import { Input } from "@/components/ui/input";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

export type BotLook = Pick<Bot, "name" | "shape" | "color">;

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

type LookProps = { look: BotLook; disabled: boolean; onChange(change: Partial<BotLook>): void };

export function LookPicker({ look, disabled, onChange }: LookProps) {
  const { dark } = useTheme();
  return (
    <View className="items-center gap-5">
      <BotShape shape={look.shape} color={look.color} size={128} />
      <View className="max-w-[300px] flex-row flex-wrap justify-center gap-1.5">
        {COLORS.map((color) => (
          <Choice key={color} label={`${COLOR_NAMES[color] ?? color} color`} selected={look.color === color} disabled={disabled} onPress={() => onChange({ color })} className="rounded-full">
            <View className="size-8 rounded-full" style={{ backgroundColor: shownColor(color, dark) }} />
          </Choice>
        ))}
      </View>
      <View className="max-w-[260px] flex-row flex-wrap justify-center gap-1.5">
        {SHAPES.map((shape) => (
          <Choice key={shape} label={`${capitalized(shape)} shape`} selected={look.shape === shape} disabled={disabled} onPress={() => onChange({ shape })} className="rounded-xl">
            <BotShape shape={shape} color={look.color} size={32} />
          </Choice>
        ))}
      </View>
    </View>
  );
}

export function BotForm({ look, input, disabled, onChange, onSubmit }: LookProps & { input: RefObject<TextInputInstance | null>; onSubmit(): void }) {
  return (
    <View className="gap-5 px-6">
      <LookPicker look={look} disabled={disabled} onChange={onChange} />
      <Input
        ref={input}
        value={look.name}
        editable={!disabled}
        onChangeText={(name) => onChange({ name })}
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
