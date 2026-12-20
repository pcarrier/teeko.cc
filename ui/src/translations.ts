import bg from "./translations/bg.json";
import de from "./translations/de.json";
import en from "./translations/en.json";
import eo from "./translations/eo.json";
import es from "./translations/es.json";
import fr from "./translations/fr.json";
import it from "./translations/it.json";
import ja from "./translations/ja.json";
import ko from "./translations/ko.json";
import pt from "./translations/pt.json";
import ru from "./translations/ru.json";
import zh from "./translations/zh.json";

type Dictionary = { [key: string]: string | Dictionary };

/** A translation, with English for any string it lacks. */
function withFallback(base: Dictionary, over: Dictionary): Dictionary {
  const merged: Dictionary = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const fallback = base[key];
    merged[key] =
      typeof value === "object" && typeof fallback === "object"
        ? withFallback(fallback, value)
        : value;
  }
  return merged;
}

const languages: Record<string, Dictionary> = {
  bg,
  de,
  en,
  eo,
  es,
  fr,
  it,
  ja,
  ko,
  pt,
  ru,
  zh,
};

/** The BCP 47 tag for each language, so browsers pick the right glyphs. */
export const htmlLang: Record<string, string> = { zh: "zh-Hans" };

export default Object.fromEntries(
  Object.entries(languages).map(([code, dictionary]) => [
    code,
    withFallback(en, dictionary),
  ]),
);
