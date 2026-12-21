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

export const V2_METHOD_LEVELS: readonly { map: TopicMapFile; examples: ExamplesFile }[] = [
  { map: topicMap3 as TopicMapFile, examples: examples3 as ExamplesFile },
  ...[topicMap4, topicMap5, topicMap6, topicMap7, topicMap8].map(map => ({ map: map as TopicMapFile, examples: NO_EXAMPLES })),
];

export const serverMethodSources = (db: SupabaseClient<Database>): MethodSources => supabaseMethodSources(db, V2_METHOD_LEVELS);
