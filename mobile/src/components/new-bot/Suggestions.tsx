import { useRef, useState } from "react";
import { Animated, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, type ScrollViewInstance, useAnimatedValue, useWindowDimensions, View } from "react-native";
import { BOT_TEMPLATES } from "../../../../shared/templates";
import { BotShape } from "@/components/BotShape";
import { Text } from "@/components/ui/text";
import { useAccessibilityText } from "@/text-size";
import { cn } from "@/lib/utils";

const LAST = BOT_TEMPLATES.length - 1;

type Props = { index: number; disabled: boolean; onIndex(index: number): void };

function Pages({ index, disabled, onIndex, page, side }: Props & { page: number; side: number }) {
  const [start] = useState(index * page);
  const offset = useAnimatedValue(start);
  const scroll = useRef<ScrollViewInstance>(null);
  const listener = (e: NativeSyntheticEvent<NativeScrollEvent>) => onIndex(Math.min(LAST, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / page))));
  return (
    <Animated.ScrollView
      ref={scroll}
      horizontal
      scrollEnabled={!disabled}
      showsHorizontalScrollIndicator={false}
      snapToInterval={page}
      disableIntervalMomentum
      decelerationRate="fast"
      contentOffset={{ x: start, y: 0 }}
      onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: offset } } }], { useNativeDriver: true, listener })}
      scrollEventThrottle={16}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: side }}
    >
      {BOT_TEMPLATES.map((t, i) => {
        const opacity = offset.interpolate({ inputRange: [(i - 1) * page, i * page, (i + 1) * page], outputRange: [0.25, 1, 0.25], extrapolate: "clamp" });
        return (
          <Animated.View key={t.key} style={{ width: page, opacity }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t.name}, ${t.role}`}
              accessibilityValue={{ text: `${i + 1} of ${BOT_TEMPLATES.length}` }}
              accessibilityState={{ selected: i === index, disabled }}
              disabled={disabled}
              onPress={() => scroll.current?.scrollTo({ x: i * page })}
              className="items-center px-2"
            >
              <BotShape shape={t.shape} color={t.color} size={168} />
              <Text className="mt-6 text-center text-xl font-semibold">{t.name}</Text>
              <Text className="mt-1 text-center text-[15px] text-muted-foreground">{t.role}</Text>
            </Pressable>
          </Animated.View>
        );
      })}
    </Animated.ScrollView>
  );
}

export function Suggestions({ index, disabled, onIndex }: Props) {
  const { width } = useWindowDimensions();
  const page = Math.round(width * (useAccessibilityText() ? 0.86 : 0.64));
  return (
    <View className="gap-6">
      <Pages key={page} index={index} disabled={disabled} onIndex={onIndex} page={page} side={(width - page) / 2} />
      <View collapsable={false} className="absolute inset-y-0 left-0 w-6" />
      <View className="flex-row justify-center gap-1.5">
        {BOT_TEMPLATES.map((t, i) => (
          <View key={t.key} className={cn("size-1.5 rounded-full", i === index ? "bg-foreground" : "bg-muted-foreground/40")} />
        ))}
      </View>
    </View>
  );
}
