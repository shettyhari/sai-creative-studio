/* Image generation reliability and recovery — brand-independent.
   1. classifyImageError: what kind of failure this is, whether it is worth retrying, what the person should know.
   2. categoryStandards: professional, provider-compliant visual standards per kind of business (from the brand's
      own industry/description — never from a brand name), used when the photo is planned AND when it is re-planned.
   3. compliantConceptPrompt: after a safety decline, the text AI writes a genuinely different concept that still
      sells the same message (the declined prompt is never resent, nothing tries to get around the provider's rules).
   4. libraryCandidates / libraryPickPrompt: approved images from the CURRENT brand's own library as the fallback. */

export const MAX_IMAGE_CALLS_PER_VISUAL = 3; /* original + at most two recovery calls, whatever happens */

export function classifyImageError(e) {
  const code = (e && e.code) || "";
  const msg = String((e && e.message) || "");
  const detail = String((e && e.detail) || "");
  const out = (kind, extra) => ({ kind, code, message: msg, detail, categories: (e && e.categories) || [], ...extra });
  if (code === "cancelled") return out("cancelled", { retry: "none" });
  if (code === "refused") return out("safety", { retry: "new-concept", label: "declined by the image provider's safety system" });
  if (code === "image_rejected") return out(/type|format|png|jpg|jpeg|webp|gif|mime/i.test(msg + detail) ? "format" : "attachment", { retry: "without-reference", label: "an attached image couldn't be used" });
  if (code === "quota_exceeded") return out("quota", { retry: "none", label: "the company image account has no credit left", admin: "An admin needs to check the provider's billing. The studio never buys credits or switches on auto-recharge." });
  if (code === "daily_limit") return out("limit", { retry: "none", label: "today's image limit for your account is used up", admin: "An admin can raise the daily limit in Admin → AI settings." });
  if (code === "rate_limited") return out("rate", { retry: "wait", waitMs: Math.min(65e3, Math.max(8e3, Number(e && e.retryAfterMs) || 20e3)), label: "the image provider is limiting requests" });
  if (code === "timeout") return out("timeout", { retry: "once", waitMs: 4e3, label: "the image provider took too long" });
  if (code === "upstream_unreachable" || code === "offline") return out("network", { retry: "once", waitMs: 5e3, label: "the image provider couldn't be reached" });
  if (code === "upstream_error" || code === "empty_image") return out("provider", { retry: "once", waitMs: 5e3, label: "the image provider had a temporary problem" });
  if (["provider_model", "unsupported_param", "not_configured", "provider_auth", "not_connected"].includes(code)) return out("config", { retry: "none", label: "image generation isn't configured correctly", admin: "An admin should check the image model and key in Admin → AI settings." });
  return out("other", { retry: "none", label: msg || "image generation failed" });
}

/* ---------- category visual standards ---------- */
const CATS = [
  { id: "wellness", test: /spa|wellness|massage|salon|beauty|skin|yoga|retreat|sauna|ayurved|aroma/i, name: "wellness and spa",
    plan: "Show calm environments, treatment rooms, products, rituals (tea, towels, stones, oils) and guests who are fully dressed — robes, loungewear or activewear — seated, walking or resting comfortably. A treatment may be suggested by a therapist in uniform with hands on a clothed shoulder or holding products.",
    avoid: "nudity or implied nudity, bare backs or bodies wrapped only in towels, people lying undressed on massage tables, sensual or intimate framing, close-ups of bare skin, bathing or shower scenes, medical or therapeutic claims" },
  { id: "health", test: /health|clinic|hospital|medical|doctor|dental|cardio|pharma|diagnos|physio|care\b/i, name: "healthcare",
    plan: "Show professional, reassuring care: clinicians in proper clinical attire, clean modern facilities, consultations at a desk, equipment shown neutrally, patients fully clothed and comfortable.",
    avoid: "blood, wounds, injections into skin, surgery, graphic or distressing medical procedures, patients in revealing gowns, fear or pain, guaranteed outcomes or before/after comparisons" },
  { id: "food", test: /food|restaurant|caf[eé]|coffee|bakery|kitchen|dining|beverage|tea\b|snack|catering|qsr/i, name: "food and beverage",
    plan: "Show appetising, freshly prepared food and drinks with natural textures in a real setting; people, if any, enjoying it naturally in everyday clothing.",
    avoid: "alcohol unless the brand serves it, smoking, messy or unhygienic scenes, exaggerated portions, unrealistic food styling" },
  { id: "kids", test: /toy|kid|child|baby|infant|school|play|family|junior|nursery/i, name: "toys, children and family",
    plan: "Show products in use with natural, wholesome play; children fully and age-appropriately dressed, supervised by a parent or carer where natural, in a safe, bright home or classroom setting.",
    avoid: "children alone in unsafe situations, swimwear or bath scenes, staged adult-like poses or makeup on children, small parts near a toddler's mouth, any suggestive framing" },
  { id: "interiors", test: /interior|furniture|decor|home|living|kitchen design|real estate|property|architect|tiles|lighting/i, name: "interiors and furniture",
    plan: "Show the product or space styled in a realistic, well-lit room with believable proportions and natural daylight; people optional and secondary.",
    avoid: "distorted perspective, impossible architecture, cluttered rooms, unrealistic scale" },
  { id: "hospitality", test: /hotel|resort|hospitality|travel|tour|stay|villa|cowork|lounge|event|venue/i, name: "hospitality and venues",
    plan: "Show inviting spaces and guest experiences: lobbies, rooms, lounges, workspaces or event setups; guests fully dressed and naturally engaged.",
    avoid: "intimate bedroom scenes, swimwear close-ups, alcohol-centred imagery unless the brand serves it" },
  { id: "mobility", test: /auto|car|bike|scooter|mobility|ev\b|electric vehicle|motor|transport|fleet/i, name: "mobility",
    plan: "Show the vehicle accurately and safely: lawful use, safety gear where it applies, realistic roads or showrooms.",
    avoid: "reckless or illegal driving, missing helmets or seatbelts, speed blur suggesting danger, invented badges or logos" },
  { id: "corporate", test: /franchise|business|corporate|finance|bank|insurance|consult|office|education|training|recruit|b2b|saas|tech/i, name: "business and professional services",
    plan: "Show credible professionals in business or smart-casual clothing in real workplaces; confident, natural interactions.",
    avoid: "money piles, guarantees of income, exaggerated success symbols, staged stock-photo handshakes" },
  { id: "fashion", test: /fashion|apparel|clothing|jewel|footwear|eyewear|accessor/i, name: "fashion and accessories",
    plan: "Show the product clearly on fully dressed models or styled flat-lay, in tasteful editorial settings.",
    avoid: "lingerie or underwear framing unless it is the product, suggestive poses, nudity" },
];
export function categoryOf(brand) {
  const t = [brand && brand.industry, brand && brand.description, brand && brand.audience].filter(Boolean).join(" ");
  return CATS.find((c) => c.test.test(t)) || null;
}
export function categoryStandards(brand) {
  const c = categoryOf(brand);
  const base = "Respectful, realistic commercial photography; every person fully and appropriately dressed for the setting; natural, non-sexualised poses; nothing graphic, unsafe or misleading.";
  return c ? { name: c.name, text: `VISUAL STANDARDS (${c.name}): ${base} ${c.plan} Do not show: ${c.avoid}.`, avoid: c.avoid } : { name: "general", text: `VISUAL STANDARDS: ${base}`, avoid: "" };
}

/* ---------- a genuinely different, compliant concept after a safety decline ---------- */
export function compliantConceptPrompt({ brand, objective, copy, refStyle, declinedPrompt, categories, standards }) {
  return `SAFE VISUAL CONCEPT. The image provider's safety system declined a photo request for an advertisement${categories && categories.length ? ` (flagged: ${categories.join(", ")})` : ""}. Do not try to get the same picture past the safety system — design a genuinely different photograph that is clearly appropriate for any audience and still sells the same message.
BRAND: ${brand.name}. Industry: ${brand.industry || "(not given)"}. ${brand.description || ""}
ADVERTISING OBJECTIVE: ${objective || "(not given)"}
APPROVED COPY (set separately, never inside the photo): ${copy || "(not given)"}
REFERENCE MOOD: ${(refStyle && refStyle.photoStyle) || "(none)"}
${standards}
THE DECLINED REQUEST (for context — change what most likely caused the decline, e.g. bodies, undress, intimacy, minors, medical procedures):
${String(declinedPrompt || "").slice(0, 1800)}
Prefer an environment, product or ritual scene, or people fully dressed in an everyday activity. Keep the same layout needs (where the subject sits and which areas stay calm).
Reply with ONLY JSON: {"subject":"the main subject","setting":"location and background","props":"supporting details","people":"who appears and what they wear, or 'no people'","lighting":"","mood":"","camera":"","avoid":["things to keep out"],"why":"one sentence: what changed and why it is appropriate"}`;
}

/* ---------- the current brand's own approved images ---------- */
const VISUAL_NAME = /visual|photo|lifestyle|hero|campaign|shoot|image|banner|interior|product/i;
export function libraryCandidates(assets, brand, { aspect } = {}) {
  const want = aspect ? aspect.w / aspect.h : null;
  return (assets || [])
    .filter((a) => a && a.brandId === brand.id && a.data && /^data:image\//.test(a.data) && !["logo", "font", "reference"].includes(a.category))
    .filter((a) => a.category === "product" || a.category === "asset" || VISUAL_NAME.test(a.name || ""))
    .filter((a) => (a.w || 0) >= 600 && (a.h || 0) >= 600)
    .map((a) => ({ a, s: (want ? -Math.abs(Math.log((a.w / a.h) / want)) * 3 : 0) + (/AI visual|Pasted visual/i.test(a.name || "") ? 1 : 0) + (a.createdAt || 0) / 1e13 }))
    .sort((x, y) => y.s - x.s).map((x) => x.a).slice(0, 4);
}
export function libraryPickPrompt({ brand, objective, copy, standards, n }) {
  return `VISUAL LIBRARY PICK. A new photograph couldn't be generated for a ${brand.name} advertisement. The ${n} attached images are approved images from ${brand.name}'s own asset library.
Objective: ${objective || "(not given)"}. Copy: ${copy || "(not given)"}.
${standards}
Choose the ONE image that best supports this advertisement as its main photograph (relevant to the message, professional, suits a full-bleed or large photo area, meets the standards above). If none is suitable, answer 0.
Reply with ONLY JSON: {"pick":0,"why":"one sentence"}`;
}
/* the same request must never be resent after a safety decline: a short fingerprint of prompt + attachments */
export function requestKey(prompt, refs) {
  const s = String(prompt) + "|" + (refs || []).map((r) => String(r).length + ":" + String(r).slice(-48)).join(",");
  let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
