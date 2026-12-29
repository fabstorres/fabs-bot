import { uuid } from "expo";
import { router, Stack, useFocusEffect, useNavigation } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, ScrollView, type ScrollViewInstance, type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { blankBot, BOT_TEMPLATES } from "../../shared/templates";
import type { ApiError } from "@/api";
import { startBot } from "@/chat";
import { BotForm } from "@/components/new-bot/BotForm";
import { Suggestions } from "@/components/new-bot/Suggestions";
import { OfflineNote } from "@/components/OfflineNote";
import { RoundButton } from "@/components/RoundButton";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { showChat } from "@/home";
import { useStore } from "@/store";

export default function NewBot() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const connected = useStore((s) => s.connection === "connected");
  const offlineShown = useStore((s) => s.offlineShown);
  const scroll = useRef<ScrollViewInstance>(null);
  const input = useRef<TextInputInstance>(null);
  const starting = useRef(false);
  const [id, setId] = useState(() => uuid.v4());
  const [index, setIndex] = useState(0);
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState(blankBot);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const bot = { ...(own ? { ...draft, name: draft.name.trim() } : { ...blankBot, ...BOT_TEMPLATES[index]! }), id };
  const ready = connected && !busy && bot.name !== "";

  const start = async () => {
    if (!ready || starting.current) return;
    starting.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const threadId = await startBot(bot);
      if (threadId && navigation.isFocused()) {
        showChat(threadId);
        return router.dismissTo("/");
      }
    } catch (e) {
      const { status, message } = e as ApiError;
      if (status === 410) setId(uuid.v4());
      setProblem(`Couldn't start the chat. ${message}`);
    }
    setBusy(false);
    starting.current = false;
  };

  const showForm = (shown: boolean) => {
    setOwn(shown);
    setProblem(null);
  };

  const back = () => {
    if (own && !busy) showForm(false);
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const showField = useCallback(() => {
    if (input.current?.isFocused()) scroll.current?.scrollToEnd();
  }, []);

  useFocusEffect(
    useCallback(() => {
      const shown = Keyboard.addListener("keyboardDidShow", showField);
      return () => shown.remove();
    }, [showField]),
  );

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <Stack.Screen options={{ gestureEnabled: !own }} />
      <View className="min-h-14 flex-row items-center px-4 py-1.5">
        <RoundButton icon={ChevronLeft} label="Back" onPress={back} />
      </View>
      {offlineShown && <OfflineNote />}
      <ScrollView
        key={own ? "form" : "suggestions"}
        ref={scroll}
        onLayout={showField}
        onContentSizeChange={showField}
        contentContainerClassName="grow"
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
      >
        {own ? (
          <BotForm look={draft} input={input} disabled={busy} onChange={(change) => setDraft({ ...draft, ...change })} onSubmit={() => void start()} />
        ) : (
          <>
            <Text role="heading" className="px-6 text-center text-2xl font-semibold tracking-tight">
              New bot
            </Text>
            <View className="grow justify-center py-6">
              <Suggestions index={index} onIndex={setIndex} disabled={busy} />
            </View>
          </>
        )}
        <View className="mt-auto gap-2 px-6 pt-4" style={{ paddingBottom: insets.bottom + (own ? 24 : 12) }}>
          {problem && (
            <Text role="alert" className="mb-2 text-center text-[15px] text-failing">
              {problem}
            </Text>
          )}
          <Button cancelable={false} onPress={() => void start()} disabled={!ready} className="h-auto min-h-14 rounded-[2rem] px-6 py-3">
            <Text className="text-base">{busy ? "Starting…" : "Start chat"}</Text>
          </Button>
          {!own && (
            <Button variant="ghost" onPress={() => showForm(true)} disabled={busy} className="h-auto min-h-11 py-2">
              <Text className="text-muted-foreground">Make your own</Text>
            </Button>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
