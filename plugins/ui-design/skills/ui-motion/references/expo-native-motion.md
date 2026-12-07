# React Native & Expo Motion (Reanimated 4)

Use when animating Expo / React Native apps (120fps ProMotion & Android high-refresh targets).

---

## 1. Architecture Floor

- **UI thread only for continuous motion:** drive all gesture-linked and scroll-linked animations with `react-native-reanimated` (`useSharedValue`, `useAnimatedStyle`, `useAnimatedScrollHandler`) and `react-native-gesture-handler` (`Gesture.Pan()`, `Gesture.Tap()`) — never bridge `Animated` with `useNativeDriver: false` or React state on every frame.
- **Keep worklets pure:** call JS-thread functions (navigation, haptics, state updates) via `scheduleOnRN` / `runOnJS` only at gesture thresholds or completion, never on every `onUpdate` tick.
- **120Hz frame budget is `8ms`:** avoid layout recalculation (`width`/`height`/`padding`) inside `useAnimatedStyle`; animate `transform` and `opacity` instead.

## 2. Physics & Haptics Defaults

- **Press feedback (`Pressable` + shared value):** scale to `0.97` on press-in (`withTiming(0.97, { duration: 100 })`), release with spring (`withSpring(1, { duration: 250, dampingRatio: 1 })`). Never scale full-width list rows — highlight row background instead.
- **Sheet & swipe dismissal:** track `translationY` 1:1 during `onUpdate`; on `onEnd`, project with `translationY + velocityY * 0.15` (or check `velocityY > 500`) to decide snap vs dismiss, and pass `velocity: event.velocityY` into `withSpring` so handoff has zero seam.
- **Haptics discipline (`expo-haptics`):**
  - Selection ticks (picker detents, segmented controls): `Haptics.selectionAsync()`.
  - Meaningful confirmations / threshold crossings (pull-to-refresh snap, toggle commit): `Haptics.impactAsync(ImpactFeedbackStyle.Light)`.
  - Outcomes (payment succeeded, validation error): `Haptics.notificationAsync(Success | Warning | Error)`.
  - **Never** fire haptics on every scroll frame or passive navigation tap.

## 3. Navigation, Lists & Reduced Motion

- **Respect native transitions:** use Expo Router / React Navigation native stack transitions (`native-stack`) instead of reimplementing JS screen slides; reserve custom shared-element/layout transitions for clear spatial continuity.
- **List item animations:** avoid staggering long `FlatList` / `FlashList` rows on mount (delays perceived load and fights virtualization). Use `LayoutAnimationConfig skipEntering` on initial mount so only newly inserted/removed rows animate.
- **Reduced motion:** check `useReducedMotion()` from Reanimated — replace travel/spring physics with short opacity fades (`150ms`) or instant state updates while keeping feedback intact.
