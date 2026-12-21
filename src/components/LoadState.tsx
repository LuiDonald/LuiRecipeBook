import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radius, spacing } from "../lib/theme";

/**
 * Shown while recipes are first loading from Supabase, or if that failed
 * (with a Retry button), instead of briefly showing empty or demo content.
 */
export function LoadState({
  error,
  onRetry,
}: {
  error?: string | null;
  onRetry?: () => void;
}) {
  return (
    <View style={styles.wrap}>
      {error ? (
        <>
          <Text style={styles.title}>Couldn't load recipes</Text>
          <Text style={styles.sub}>Check the internet connection, then try again.</Text>
          {onRetry ? (
            <Pressable style={styles.btn} onPress={onRetry} accessibilityRole="button">
              <Text style={styles.btnText}>Retry</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <ActivityIndicator color={colors.primary} size="large" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.xl,
    gap: spacing.sm,
  },
  title: { fontSize: 18, fontWeight: "700", color: colors.text },
  sub: { color: colors.textMuted, textAlign: "center" },
  btn: {
    marginTop: spacing.md,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  btnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
