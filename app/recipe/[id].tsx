import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { LoadState } from "../../src/components/LoadState";
import { useRecipe, recipeStore } from "../../src/data/recipeStore";
import { useRecipeNotes, addNote, deleteNote } from "../../src/data/recipeNotes";
import { useShoppingList, shoppingList } from "../../src/data/shoppingList";
import { useAuth } from "../../src/lib/auth";
import { confirmDialog, alertDialog } from "../../src/lib/dialogs";
import { colors, maxContentWidth, radius, spacing, wideMaxContentWidth } from "../../src/lib/theme";
import { useLayout } from "../../src/lib/useLayout";
import { scaleLine } from "../../src/lib/quantity";
import { useKitchenLog, describeDay } from "../../src/data/kitchenLog";

/** Multipliers offered by the ingredient scaler. */
const SCALES = [0.5, 1, 1.5, 2, 3];

function scaleLabel(s: number): string {
  return `${s === 0.5 ? "½" : s === 1.5 ? "1½" : s}×`;
}

/** Format an ISO timestamp as a short, readable date + time. */
function formatNoteDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { wide } = useLayout();
  const { recipe, loading, error: loadError, reload } = useRecipe(id);
  const { isEditor, email } = useAuth();
  const { notes, loading: notesLoading, refresh: refreshNotes } =
    useRecipeNotes(id);
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  // Ingredient scaler: only changes what's shown here, never the saved recipe
  // or the shopping list. Resets when you open another recipe.
  const [scale, setScale] = useState(1);
  useEffect(() => setScale(1), [id]);
  useShoppingList(); // subscribe for re-renders
  const inShoppingList = recipe ? shoppingList.has(recipe.id) : false;
  const kitchen = useKitchenLog();
  const favorite = recipe ? kitchen.isFavorite(recipe.id) : false;
  const cookedDays = recipe ? kitchen.cookedDays(recipe.id) : [];
  const cookedToday = recipe ? kitchen.cookedToday(recipe.id) : false;

  if (!recipe && loadError) {
    return <LoadState error={loadError} onRetry={reload} />;
  }

  if (!recipe) {
    return (
      <View style={styles.centered}>
        {loading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <Text style={styles.muted}>Recipe not found.</Text>
        )}
      </View>
    );
  }

  const confirmDelete = async () => {
    const ok = await confirmDialog(
      "Delete recipe",
      `Delete “${recipe.title}”? It will be hidden from the app but can be recovered.`,
      { confirmText: "Delete", destructive: true }
    );
    if (!ok) return;
    try {
      await recipeStore.remove(recipe.id);
      router.canGoBack() ? router.back() : router.replace("/");
    } catch (e: any) {
      alertDialog("Couldn’t delete", e?.message ?? "Unknown error");
    }
  };

  const onAddNote = async () => {
    const text = noteText.trim();
    if (!text || savingNote) return;
    setSavingNote(true);
    try {
      await addNote(recipe.id, text, email ?? "owner");
      setNoteText("");
      await refreshNotes();
    } catch (e: any) {
      alertDialog("Couldn’t add note", e?.message ?? "Unknown error");
    } finally {
      setSavingNote(false);
    }
  };

  const onDeleteNote = async (noteId: string) => {
    const ok = await confirmDialog("Remove note", "Remove this note?", {
      confirmText: "Remove",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteNote(noteId);
      await refreshNotes();
    } catch (e: any) {
      alertDialog("Couldn’t remove note", e?.message ?? "Unknown error");
    }
  };

  const stackScreen = (
  <Stack.Screen
    options={{
      title: recipe.title || "Recipe",
      // Explicit back control so it also shows on web and after saving
      // a new recipe (returns to the previous screen, or home).
      headerLeft: () => (
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
          hitSlop={12}
          style={styles.backBtn}
        >
          <Text style={styles.backText}>‹ Back</Text>
        </Pressable>
      ),
      headerRight: isEditor
        ? () => (
            <Pressable
              onPress={() => router.push(`/edit/${recipe.id}`)}
              hitSlop={12}
            >
              <Text style={styles.headerAction}>Edit</Text>
            </Pressable>
          )
        : undefined,
    }}
  />
  );

  const heroBlock = recipe.photoUrl ? (
    <Image source={{ uri: recipe.photoUrl }} style={[styles.hero, wide && styles.heroWide]} />
  ) : (
    <View style={[styles.hero, wide && styles.heroWide, styles.heroPlaceholder]}>
      <Text style={styles.muted}>No photo</Text>
    </View>
  );

  const headerBlock = (
  <View style={styles.section}>
    {recipe.category ? (
      <Text style={styles.category}>{recipe.category}</Text>
    ) : null}
    <View style={styles.titleRow}>
      <Text style={[styles.title, styles.titleFlex]}>{recipe.title}</Text>
      <Pressable
        onPress={() => kitchen.toggleFavorite(recipe.id)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityState={{ selected: favorite }}
        accessibilityLabel={favorite ? "Remove from favorites" : "Add to favorites"}
      >
        <Text style={[styles.star, favorite && styles.starOn]}>
          {favorite ? "★" : "☆"}
        </Text>
      </Pressable>
    </View>
    {cookedDays.length > 0 ? (
      <Text style={styles.cookedLine}>
        Cooked {cookedDays.length} time{cookedDays.length === 1 ? "" : "s"} · last{" "}
        {describeDay(cookedDays[cookedDays.length - 1])}
      </Text>
    ) : null}
    {recipe.description ? (
      <Text style={styles.description}>{recipe.description}</Text>
    ) : null}
    {recipe.tags.length > 0 && (
      <View style={styles.tagRow}>
        {recipe.tags.map((tag) => (
          <View key={tag} style={styles.tag}>
            <Text style={styles.tagText}>{tag}</Text>
          </View>
        ))}
      </View>
    )}
  </View>
  );

  const actionsBlock = (
  <View style={styles.section}>
    <Pressable
      style={[styles.shopBtn, inShoppingList && styles.shopBtnActive]}
      onPress={() => shoppingList.toggleRecipe(recipe.id)}
    >
      <Text
        style={[styles.shopText, inShoppingList && styles.shopTextActive]}
      >
        {inShoppingList
          ? "✓ In shopping list — tap to remove"
          : "＋ Add to shopping list"}
      </Text>
    </Pressable>
    <Pressable
      style={[styles.shopBtn, cookedToday && styles.shopBtnActive]}
      onPress={() =>
        cookedToday ? kitchen.unlogToday(recipe.id) : kitchen.logCooked(recipe.id)
      }
      accessibilityRole="button"
    >
      <Text style={[styles.shopText, cookedToday && styles.shopTextActive]}>
        {cookedToday ? "✓ Made today — tap to undo" : "🍳 I made this today"}
      </Text>
    </Pressable>
  </View>
  );

  const ingredientsBlock = (
  <View style={styles.section}>
    <View style={styles.ingredientsHeader}>
      <Text style={[styles.heading, styles.headingInline]}>Ingredients</Text>
      {recipe.ingredients.length > 0 ? (
        <View style={styles.scaler} accessibilityRole="radiogroup">
          {SCALES.map((s) => (
            <Pressable
              key={s}
              onPress={() => setScale(s)}
              style={[styles.scaleBtn, scale === s && styles.scaleBtnOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: scale === s }}
              accessibilityLabel={`Scale ingredients ${scaleLabel(s)}`}
              hitSlop={4}
            >
              <Text style={[styles.scaleText, scale === s && styles.scaleTextOn]}>
                {scaleLabel(s)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
    {scale !== 1 ? (
      <Text style={styles.scaleNote}>
        Amounts shown at {scaleLabel(scale)}. Steps and the shopping list use the
        original amounts.
      </Text>
    ) : null}
    {recipe.ingredients.length === 0 ? (
      <Text style={styles.muted}>No ingredients yet.</Text>
    ) : (
      recipe.ingredients.map((item, i) => {
        const shown = scaleLine(item, scale);
        return (
          <View key={i} style={styles.listItem}>
            <Text style={styles.bullet}>•</Text>
            <Text style={[styles.listText, wide && styles.listTextWide, shown !== item && styles.scaledText]}>
              {shown}
            </Text>
          </View>
        );
      })
    )}
  </View>
  );

  const stepsBlock = (
  <View style={styles.section}>
    <Text style={styles.heading}>Steps</Text>
    {recipe.steps.length > 0 ? (
      <Pressable
        style={styles.cookBtn}
        onPress={() =>
          router.push({
            pathname: "/cook/[id]",
            params: { id: recipe.id, scale: String(scale) },
          })
        }
        accessibilityRole="button"
      >
        <Text style={styles.cookBtnText}>
          ▶ Start cooking{scale !== 1 ? ` (${scaleLabel(scale)})` : ""}
        </Text>
      </Pressable>
    ) : null}
    {recipe.steps.length === 0 ? (
      <Text style={styles.muted}>No steps yet.</Text>
    ) : (
      recipe.steps.map((step, i) => (
        <View key={i} style={styles.listItem}>
          <Text style={[styles.stepNumber, wide && styles.stepNumberWide]}>{i + 1}</Text>
          <Text style={[styles.listText, wide && styles.listTextWide]}>{step}</Text>
        </View>
      ))
    )}
  </View>
  );

  const notesBlock = (
  <View style={styles.section}>
    <Text style={styles.heading}>Cooking notes</Text>

    {isEditor && (
      <View style={styles.noteComposer}>
        <TextInput
          style={styles.noteInput}
          placeholder="Add a note (e.g. “used 1.5 tbsp soy sauce, less salty”)"
          placeholderTextColor={colors.textMuted}
          value={noteText}
          onChangeText={setNoteText}
          multiline
          editable={!savingNote}
        />
        <Pressable
          style={[
            styles.addNoteBtn,
            (!noteText.trim() || savingNote) && styles.addNoteBtnDisabled,
          ]}
          onPress={onAddNote}
          disabled={!noteText.trim() || savingNote}
        >
          {savingNote ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={styles.addNoteText}>Add note</Text>
          )}
        </Pressable>
      </View>
    )}

    {notesLoading && notes.length === 0 ? (
      <ActivityIndicator color={colors.primary} />
    ) : notes.length === 0 ? (
      <Text style={styles.muted}>No notes yet.</Text>
    ) : (
      notes.map((note) => (
        <View key={note.id} style={styles.noteCard}>
          <Text style={styles.noteText}>{note.text}</Text>
          <View style={styles.noteFooter}>
            <Text style={styles.noteMeta}>
              {note.author} · {formatNoteDate(note.createdAt)}
            </Text>
            {isEditor && (
              <Pressable
                onPress={() => onDeleteNote(note.id)}
                hitSlop={8}
              >
                <Text style={styles.noteRemove}>Remove</Text>
              </Pressable>
            )}
          </View>
        </View>
      ))
    )}
  </View>
  );

  const deleteBlock = isEditor ? (
    <Pressable style={styles.deleteBtn} onPress={confirmDelete}>
      <Text style={styles.deleteText}>Delete recipe</Text>
    </Pressable>
  ) : null;

  if (wide) {
    // Landscape tablet / laptop: ingredients on the left, steps on the right,
    // each scrolling on its own so the ingredient list stays in view while
    // you work down the steps.
    return (
      <View style={styles.wideRow}>
        {stackScreen}
        <ScrollView
          style={styles.wideLeft}
          contentContainerStyle={styles.wideColumnContent}
        >
          {heroBlock}
          {headerBlock}
          {actionsBlock}
          {ingredientsBlock}
        </ScrollView>
        <ScrollView
          style={styles.wideRight}
          contentContainerStyle={styles.wideColumnContent}
        >
          {stepsBlock}
          {notesBlock}
          {deleteBlock}
        </ScrollView>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      {stackScreen}
      {heroBlock}
      {headerBlock}
      {actionsBlock}
      {ingredientsBlock}
      {stepsBlock}
      {notesBlock}
      {deleteBlock}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: {
    paddingBottom: spacing.xl * 2,
    width: "100%",
    maxWidth: maxContentWidth,
    alignSelf: "center",
  },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  backBtn: { paddingHorizontal: spacing.sm },
  backText: { color: colors.primary, fontSize: 16, fontWeight: "600" },
  headerAction: { color: colors.primary, fontSize: 16, fontWeight: "600" },
  hero: { width: "100%", height: 240, backgroundColor: colors.primarySoft },
  heroWide: {
    width: undefined,
    alignSelf: "stretch",
    marginHorizontal: spacing.lg,
    height: 200,
    borderRadius: radius.md,
  },
  wideRow: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: colors.bg,
    width: "100%",
    maxWidth: wideMaxContentWidth,
    alignSelf: "center",
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  wideLeft: { flex: 2, minWidth: 0 },
  wideRight: { flex: 3, minWidth: 0 },
  wideColumnContent: { paddingTop: spacing.lg, paddingBottom: spacing.xl * 2 },
  heroPlaceholder: { alignItems: "center", justifyContent: "center" },
  section: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.sm,
  },
  category: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.primary,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  title: { fontSize: 24, fontWeight: "700", color: colors.text },
  description: { fontSize: 15, color: colors.textMuted, lineHeight: 22 },
  heading: {
    fontSize: 18,
    fontWeight: "700",
    color: colors.text,
    marginBottom: spacing.xs,
  },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tag: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  tagText: { color: colors.primary, fontSize: 12, fontWeight: "600" },
  listItem: { flexDirection: "row", gap: spacing.sm, paddingVertical: 4 },
  bullet: { color: colors.primary, fontSize: 16, lineHeight: 22 },
  stepNumber: {
    color: "#fff",
    backgroundColor: colors.primary,
    width: 22,
    height: 22,
    borderRadius: 11,
    textAlign: "center",
    lineHeight: 22,
    fontSize: 12,
    fontWeight: "700",
    overflow: "hidden",
  },
  listText: { flex: 1, fontSize: 15, color: colors.text, lineHeight: 22 },
  // Larger text in the wide layout, readable from across the counter.
  listTextWide: { fontSize: 18, lineHeight: 27 },
  stepNumberWide: { width: 26, height: 26, borderRadius: 13, lineHeight: 26, fontSize: 14 },
  scaledText: { fontWeight: "600" },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  titleFlex: { flex: 1 },
  star: { fontSize: 30, lineHeight: 32, color: colors.textMuted },
  starOn: { color: "#F2A900" },
  cookedLine: { fontSize: 13, color: colors.primary, fontWeight: "600" },
  cookBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
    marginBottom: spacing.xs,
  },
  cookBtnText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  ingredientsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  headingInline: { marginBottom: 0 },
  scaler: {
    flexDirection: "row",
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
    padding: 2,
  },
  scaleBtn: {
    minWidth: 40,
    paddingVertical: 4,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm - 2,
    alignItems: "center",
  },
  scaleBtnOn: { backgroundColor: colors.primary },
  scaleText: { fontSize: 13, fontWeight: "700", color: colors.primary },
  scaleTextOn: { color: "#fff" },
  scaleNote: { fontSize: 13, color: colors.textMuted, marginBottom: spacing.xs },
  muted: { color: colors.textMuted },
  noteComposer: { gap: spacing.sm, marginBottom: spacing.sm },
  noteInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    padding: spacing.md,
    fontSize: 15,
    color: colors.text,
    minHeight: 72,
    textAlignVertical: "top",
  },
  addNoteBtn: {
    alignSelf: "flex-start",
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    minWidth: 96,
    alignItems: "center",
  },
  addNoteBtnDisabled: { opacity: 0.5 },
  addNoteText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  noteCard: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  shopBtn: {
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  shopBtnActive: { backgroundColor: colors.primarySoft },
  shopText: { color: colors.primary, fontWeight: "700", fontSize: 15 },
  shopTextActive: { color: colors.primary },
  noteText: { fontSize: 15, color: colors.text, lineHeight: 22 },
  noteFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  noteMeta: { fontSize: 12, color: colors.textMuted },
  noteRemove: { fontSize: 12, fontWeight: "700", color: colors.danger },
  deleteBtn: {
    marginTop: spacing.xl,
    marginHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  deleteText: { color: colors.danger, fontWeight: "600", fontSize: 15 },
});
