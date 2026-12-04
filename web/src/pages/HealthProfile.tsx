// Your health profile: focus, language, life stage, lifestyle, conditions and medicines.
// The same pieces as onboarding, editable any time. Everything here is private to you.
import { useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase.ts";
import { useConditions, useMedications, useProfile, useUserId } from "../lib/hooks.ts";
import { medDraft, saveConditions, saveMedications } from "../lib/healthProfile.ts";
import type { Profile } from "../lib/types.ts";
import { ConditionsField, FocusField, LanguageField, LifeStageField, LifestyleFields, MedicationRows } from "../components/HealthProfileFields.tsx";
import type { Lifestyle, MedDraft } from "../components/HealthProfileFields.tsx";
import { Alert, Button, Card, Skeleton, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

export function HealthProfile() {
  const profile = useProfile();
  const conditions = useConditions();
  const meds = useMedications();
  if (profile.isLoading || conditions.isLoading || meds.isLoading) return <Skeleton height={320} />;
  if (!profile.data || !conditions.data || !meds.data) return <Alert tone="bad">Couldn't load your profile. Check your connection and try again.</Alert>;
  return <Form profile={profile.data} conditions={conditions.data} meds={meds.data} />;
}

function Form({ profile, conditions, meds }: {
  profile: Profile;
  conditions: NonNullable<ReturnType<typeof useConditions>["data"]>;
  meds: NonNullable<ReturnType<typeof useMedications>["data"]>;
}) {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const [focus, setFocus] = useState(profile.health_focus ?? []);
  const [language, setLanguage] = useState(profile.language ?? "en");
  const [lifeStage, setLifeStage] = useState(profile.life_stage ?? "none");
  const [life, setLife] = useState<Lifestyle>({ sleep_quality: profile.sleep_quality, stress_level: profile.stress_level, smoking: profile.smoking, alcohol: profile.alcohol, work_pattern: profile.work_pattern });
  const [conds, setConds] = useState(() => conditions.filter((c) => c.status !== "resolved").map((c) => c.name));
  const [drafts, setDrafts] = useState<MedDraft[]>(() => meds.filter((m) => m.active).map(medDraft));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const up = await supabase.from("profiles").update({
        health_focus: focus, language, life_stage: lifeStage, ...life, health_profile_at: new Date().toISOString(),
      }).eq("id", uid);
      if (up.error) throw new Error(up.error.message);
      await saveConditions(uid, conditions, conds);
      await saveMedications(uid, meds, drafts);
      await Promise.all(["profile", "conditions", "medications", "reminders", "targets"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      toast("Health profile saved. Your next plans use it.");
      nav("/me");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack stack-lg" style={{ maxWidth: 640 }}>
      <PageHeader back="/me" title="Health profile" sub="What Ojas should know to plan for you. Private to you; your household never sees it." />
      <Card title="Focus"><FocusField value={focus} onChange={setFocus} /></Card>
      <Card title="Language"><LanguageField value={language} onChange={setLanguage} /></Card>
      {profile.sex !== "male" && <Card title="Life stage"><LifeStageField value={lifeStage} onChange={setLifeStage} /></Card>}
      <Card title="Lifestyle"><LifestyleFields value={life} onChange={setLife} /></Card>
      <Card title="Conditions"><ConditionsField value={conds} onChange={setConds} /></Card>
      <Card title="Medicines"><MedicationRows value={drafts} onChange={setDrafts} /></Card>
      {error && <Alert tone="bad">{error}</Alert>}
      <div className="sticky-actions">
        <Button block onClick={save} loading={busy}>Save</Button>
      </div>
    </div>
  );
}
