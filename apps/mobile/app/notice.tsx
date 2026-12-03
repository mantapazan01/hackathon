/**
 * Листы банка: «Уведомления» (колокольчик), «Настройки» (шестерёнка), «Реквизиты» (быстрое действие на главной).
 * Реквизиты — из профиля клиента в банке (оболочка шлюза), счета полностью; «Поделиться» — системное меню.
 * Уведомления — из оболочки шлюза: сколько ждёт подписи и последние платежи со статусами банка; ничего не досчитывается.
 * Лист выезжает снизу и уезжает обратно плавно; касание затемнения или «Готово» закрывает его.
 */
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from "react-native";
import {
  formatAccountTail,
  formatDayMonth,
  formatIbanGrouped,
  formatMoney,
  plural,
  type ShellHome,
} from "@app/shared";
import { C, Dim, Edge, Ico, P, Tap, Tx, useFrame } from "../src/dk/kit";
import { TealFill } from "../src/dk/light";
import { api } from "../src/net/gateway";
import { useSession } from "../src/state/session";
import { toast } from "../src/ui/toast";

const NATIVE = Platform.OS !== "web";

type Item = { title: string; sub?: string; accent?: boolean; go: () => void };

// последние данные главной: повторное открытие листа — сразу с содержимым, без «Загружаю…»
let cache: { sid: string; home: ShellHome } | null = null;
const OPEN = Easing.bezier(0.22, 1, 0.36, 1);

export default function Notice() {
  // account — открыли с карточки счёта на главной: реквизиты именно этого счёта и его остаток
  const { kind, account } = useLocalSearchParams<{
    kind?: string;
    account?: string;
  }>();
  const settings = kind === "settings";
  const req = kind === "requisites";
  const { session, logout } = useSession();
  const { bottom } = useFrame();
  const [home, setHome] = useState<ShellHome | null>(() =>
    cache && cache.sid === session?.sessionId ? cache.home : null,
  );
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!session || settings) return;
    api
      .home(session.sessionId)
      .then((h) => {
        cache = { sid: session.sessionId, home: h };
        setHome(h);
      })
      .catch(() => undefined);
  }, [session, settings]);
  // лист вылетает, когда содержимое уже есть (иначе он растёт посреди полёта и дёргается); не дольше 450 мс
  const ready = settings || home !== null;
  const [go0, setGo0] = useState(ready);
  useEffect(() => {
    if (ready) return setGo0(true);
    const t = setTimeout(() => setGo0(true), 450);
    return () => clearTimeout(t);
  }, [ready]);
  useEffect(() => {
    if (!go0) return;
    // кадр на отрисовку экрана, затем мягкий выезд с долгим торможением — без пружинного дрожания
    let a: Animated.CompositeAnimation | null = null;
    const raf = requestAnimationFrame(() => {
      a = Animated.timing(v, {
        toValue: 1,
        duration: 560,
        easing: OPEN,
        useNativeDriver: NATIVE,
      });
      a.start();
    });
    return () => {
      cancelAnimationFrame(raf);
      a?.stop();
    };
  }, [go0, v]);

  const leave = (then?: () => void) =>
    Animated.timing(v, {
      toValue: 0,
      duration: 300,
      easing: Easing.bezier(0.4, 0, 0.8, 0.4),
      useNativeDriver: NATIVE,
    }).start(() => {
      router.back();
      if (then) setTimeout(then, 60);
    });
  const go = (href: Href) => () => leave(() => router.push(href));

  const items: Item[] = settings
    ? [
        {
          title: "Профиль и счета",
          sub: "Остатки, ключ подписи на этом устройстве",
          go: go("/profile"),
        },
        {
          title: "Журнал помощника",
          sub: "Что Фин делал и что вы подтвердили",
          go: go("/journal"),
        },
        {
          title: "Подушка «Свободно сегодня»",
          sub: "Сумма, которую Фин не трогает",
          go: go("/cushion"),
        },
        {
          title: "Сменить клиента",
          go: () =>
            leave(
              () => void logout().then(() => router.replace("/client-select")),
            ),
        },
      ]
    : [
        ...(home?.toSign
          ? [
              {
                title: `Ждёт подписи: ${home.toSign} ${plural(home.toSign, "платёж", "платежа", "платежей")}`,
                sub: "Откройте и подпишите",
                accent: true,
                go: go({
                  pathname: "/bank/docs",
                  params: { filter: "pending" },
                }),
              },
            ]
          : []),
        ...(home?.recent ?? []).slice(0, 5).map((r) => ({
          title: `${r.number ? `№ ${r.number} · ` : ""}${r.payeeName}`,
          sub: `${formatMoney(r.amountKopecks)} · ${r.statusName.toLowerCase()} · ${formatDayMonth(r.date)}`,
          go: r.id
            ? go({ pathname: "/doc/[id]", params: { id: String(r.id) } })
            : go({ pathname: "/bank/docs", params: { filter: "all" } }),
        })),
      ];

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            opacity: v.interpolate({
              inputRange: [0, 0.6, 1],
              outputRange: [0, 0.85, 1],
            }),
          },
        ]}
      >
        <Dim onPress={() => leave()} />
      </Animated.View>
      <View
        style={{ flex: 1, justifyContent: "flex-end" }}
        pointerEvents="box-none"
      >
        <Animated.View
          style={[
            styles.sheet,
            {
              paddingBottom: bottom + 14,
              transform: [
                {
                  translateY: v.interpolate({
                    inputRange: [0, 1],
                    outputRange: [620, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <TealFill radius={[34, 34, 0, 0]} cx={0.5} cy={0.05} />
          <Edge r={[34, 34, 0, 0]} />
          <View
            style={{
              alignSelf: "center",
              width: 40,
              height: 5,
              borderRadius: 3,
              backgroundColor: "rgba(255,255,255,.28)",
              marginBottom: 16,
            }}
          />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Tx size={22} w={600} ls={-0.02} c="#fff">
              {settings
                ? "Настройки"
                : req
                  ? account
                    ? `Счёт ${formatAccountTail(account)}`
                    : "Реквизиты"
                  : "Уведомления"}
            </Tx>
            <Tap
              onPress={() => leave()}
              label="Готово"
              scale={0.95}
              hitSlop={10}
            >
              <Tx size={16} w={500} c="rgba(255,255,255,.75)">
                Готово
              </Tx>
            </Tap>
          </View>
          {/* строки догоняют лист: проявляются и чуть поднимаются на последней трети выезда */}
          <Animated.View
            style={{
              opacity: v.interpolate({
                inputRange: [0, 0.45, 1],
                outputRange: [0, 0.2, 1],
              }),
              transform: [
                {
                  translateY: v.interpolate({
                    inputRange: [0, 1],
                    outputRange: [28, 0],
                  }),
                },
              ],
            }}
          >
            <ScrollView
              style={{ maxHeight: 440, marginTop: 12 }}
              showsVerticalScrollIndicator={false}
            >
              {!settings && !req && home && !items.length ? (
                <Tx
                  size={15}
                  c="rgba(255,255,255,.62)"
                  style={{ paddingVertical: 18 }}
                >
                  Новых уведомлений нет
                </Tx>
              ) : null}
              {!settings && !home ? (
                <Tx
                  size={15}
                  c="rgba(255,255,255,.62)"
                  style={{ paddingVertical: 18 }}
                >
                  Загружаю…
                </Tx>
              ) : null}
              {req && home ? (
                <Requisites home={home} account={account} />
              ) : null}
              {!req &&
                items.map((it, i) => (
                  <Tap
                    key={it.title + i}
                    onPress={it.go}
                    label={it.title}
                    scale={0.98}
                  >
                    <View
                      style={{
                        minHeight: 62,
                        paddingVertical: 10,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        borderTopWidth: i ? 1 : 0,
                        borderTopColor: "rgba(255,255,255,.1)",
                      }}
                    >
                      {it.accent ? (
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: C.mint,
                          }}
                        />
                      ) : null}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Tx size={16} w={500} c="#fff" lines={1}>
                          {it.title}
                        </Tx>
                        {it.sub ? (
                          <Tx
                            size={13}
                            c="rgba(255,255,255,.6)"
                            lines={1}
                            style={{ marginTop: 2 }}
                          >
                            {it.sub}
                          </Tx>
                        ) : null}
                      </View>
                      <Ico
                        d={P.next}
                        size={16}
                        c="rgba(255,255,255,.5)"
                        sw={2}
                      />
                    </View>
                  </Tap>
                ))}
            </ScrollView>
          </Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    paddingTop: 10,
    paddingHorizontal: 20,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    overflow: "hidden",
  },
});

/** Реквизиты клиента: строки «подпись — значение», счета полностью (с группами по 4), внизу «Поделиться». */
function Requisites({ home, account }: { home: ShellHome; account?: string }) {
  const c = home.client;
  const one = account
    ? home.accounts.find((a) => a.accountNumber === account)
    : undefined;
  const rows: Array<[string, string]> = [
    ["Получатель", c.name],
    ["УНП", c.unp],
    ["Банк", c.bankName],
    ...(c.bic ? ([["БИК", c.bic]] as Array<[string, string]>) : []),
    ...(one
      ? ([
          ["Счёт", formatIbanGrouped(one.accountNumber)],
          ...(one.balanceKopecks !== null
            ? ([["Остаток", formatMoney(one.balanceKopecks)]] as Array<
                [string, string]
              >)
            : []),
        ] as Array<[string, string]>)
      : home.accounts.map(
          (a, i) =>
            [
              home.accounts.length > 1 ? `Счёт ${i + 1}` : "Счёт",
              formatIbanGrouped(a.accountNumber),
            ] as [string, string],
        )),
  ];
  const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n");
  const share = async () => {
    try {
      if (Platform.OS === "web") {
        const nav = globalThis.navigator as Navigator | undefined;
        if (nav?.share) await nav.share({ title: "Реквизиты", text });
        else if (nav?.clipboard) {
          await nav.clipboard.writeText(text);
          toast("Реквизиты скопированы");
        }
      } else await Share.share({ message: text, title: "Реквизиты" });
    } catch {
      // пользователь закрыл меню — ничего не делаем
    }
  };
  return (
    <View>
      {rows.map(([k, v], i) => (
        <View
          key={k}
          style={{
            paddingVertical: 10,
            borderTopWidth: i ? 1 : 0,
            borderTopColor: "rgba(255,255,255,.1)",
          }}
        >
          <Tx size={13} c="rgba(255,255,255,.6)">
            {k}
          </Tx>
          <Tx
            size={16}
            w={500}
            c="#fff"
            lh={1.3}
            style={{ marginTop: 2 }}
            selectable
          >
            {v}
          </Tx>
        </View>
      ))}
      <Tap
        onPress={() => void share()}
        label="Поделиться реквизитами"
        scale={0.97}
        style={{ marginTop: 14 }}
      >
        <View
          style={{
            height: 54,
            borderRadius: 27,
            backgroundColor: "#fff",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Tx size={16} w={600} c={C.ink}>
            Поделиться
          </Tx>
        </View>
      </Tap>
    </View>
  );
}
