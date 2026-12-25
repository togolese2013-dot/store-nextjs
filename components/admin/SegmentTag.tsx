import { AMBER, GREEN, GREY, Tag } from "@/components/admin/VentesTable";
import { SEGMENTS, type Segment } from "@/lib/clients-regles";

export default function SegmentTag({ segment }: { segment: Segment }) {
  return <Tag label={SEGMENTS[segment].label} color={segment === "relancer" ? AMBER : segment === "jamais" ? GREY : GREEN} />;
}
