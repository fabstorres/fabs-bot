import { TextInput, View } from "react-native";
import { Text } from "@/components/ui/text";
import { FILLER, type Typing } from "@/typing";

export function TypeField({ typing, onClose }: { typing: Typing; onClose(): void }) {
  return (
    <View accessibilityElementsHidden className="h-11 min-w-0 flex-1 justify-center overflow-hidden rounded-full border border-border bg-secondary">
      <Text numberOfLines={1} maxFontSizeMultiplier={1.4} className="px-3 text-center text-sm text-muted-foreground">
        Hold to paste
      </Text>
      <TextInput
        autoFocus
        multiline
        defaultValue={FILLER}
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        smartInsertDelete={false}
        autoComplete="off"
        textContentType="none"
        allowFontScaling={false}
        selectionColor="transparent"
        onFocus={typing.start}
        onKeyPress={(e) => typing.key(e.nativeEvent.key)}
        onChangeText={typing.change}
        onSelectionChange={(e) => typing.select(e.nativeEvent.selection)}
        onSubmitEditing={typing.enter}
        onBlur={onClose}
        className="absolute inset-0 px-4 py-2.5"
        style={{ color: "transparent", fontSize: 1 }}
      />
    </View>
  );
}
