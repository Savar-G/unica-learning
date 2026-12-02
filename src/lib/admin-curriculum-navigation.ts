import { curriculumHref, type CurriculumFounder, type TopicView } from "@/lib/admin-curriculum";

type Approval = Pick<TopicView, "number" | "signed">;

function detailHref(topic: Approval | undefined) {
  return topic ? `${curriculumHref({ topic: topic.number })}#cu-topic-${topic.number}` : null;
}

export function curriculumTopicNav(topics: readonly Approval[], current: number, you: CurriculumFounder | null) {
  const at = topics.findIndex((topic) => topic.number === current);
  const following = topics.slice(at + 1);
  const unapproved = you ? [...following, ...topics.slice(0, at)].find((topic) => !topic.signed[you]) : undefined;
  return { previous: detailHref(topics[at - 1]), next: detailHref(following[0]), unapproved: detailHref(unapproved) };
}
