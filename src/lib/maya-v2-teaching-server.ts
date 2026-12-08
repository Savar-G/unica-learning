// Server sources for Maya's v2 teaching brief (UNI-394): the hosted method records and the repo's level files.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { supabaseMethodSources, type ExamplesFile, type MethodSources, type TopicMapFile } from "@/lib/maya-v2-teaching";
import topicMap3 from "../../docs/workbook-v2-levels/level-3/topic-map.json";
import examples3 from "../../docs/workbook-v2-levels/level-3/worked-examples.json";
import topicMap4 from "../../docs/workbook-v2-levels/level-4/topic-map.json";
import topicMap5 from "../../docs/workbook-v2-levels/level-5/topic-map.json";
import topicMap6 from "../../docs/workbook-v2-levels/level-6/topic-map.json";
import topicMap7 from "../../docs/workbook-v2-levels/level-7/topic-map.json";
import topicMap8 from "../../docs/workbook-v2-levels/level-8/topic-map.json";

const NO_EXAMPLES: ExamplesFile = { examples: [] };

/**
 * Levels 3 to 8 (UNI-395): each level's topic map names its method records, so a record is used as soon as it is imported
 * and approved. Only Level 3 has approved worked examples yet; another level teaches without them until its file lands.
 */
export const V2_METHOD_LEVELS: readonly { map: TopicMapFile; examples: ExamplesFile }[] = [
  { map: topicMap3 as TopicMapFile, examples: examples3 as ExamplesFile },
  ...[topicMap4, topicMap5, topicMap6, topicMap7, topicMap8].map(map => ({ map: map as TopicMapFile, examples: NO_EXAMPLES })),
];

export const serverMethodSources = (db: SupabaseClient<Database>): MethodSources => supabaseMethodSources(db, V2_METHOD_LEVELS);
