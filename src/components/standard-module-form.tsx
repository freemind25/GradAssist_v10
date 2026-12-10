"use client";

import type * as React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

interface StandardModuleFormProps {
  continuousAssessmentWeight: number;
  setContinuousAssessmentWeight: (value: number) => void;
}

/**
 * Réglage de la pondération d'une matière classique.
 * Les notes elles-mêmes se saisissent uniquement dans la table par étudiant,
 * pour éviter deux saisies concurrentes.
 */
export function StandardModuleForm({
  continuousAssessmentWeight,
  setContinuousAssessmentWeight,
}: StandardModuleFormProps) {

  const examWeight = 100 - continuousAssessmentWeight;

  const handleWeightChange = (value: number[]) => {
    setContinuousAssessmentWeight(value[0]);
  };

  return (
    <Card className="shadow-lg border-t-4 border-primary">
      <CardHeader>
        <CardTitle className="text-xl">Pondération de la Matière</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Label>Pondération des Notes</Label>
        <div className="relative pt-8">
          <Slider
            value={[continuousAssessmentWeight]}
            onValueChange={handleWeightChange}
            min={30}
            max={70}
            step={5}
          />
          <div className="flex justify-between text-sm text-muted-foreground mt-2">
            <span>30%</span>
            <span>50%</span>
            <span>70%</span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 text-center">
            <div>
              <p className="font-semibold">Contrôle Continu</p>
              <p className="text-lg text-primary font-bold">{continuousAssessmentWeight}%</p>
            </div>
            <div>
              <p className="font-semibold">Examen</p>
              <p className="text-lg text-primary font-bold">{examWeight}%</p>
            </div>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Les notes CC et examen se saisissent dans la table « Notes par étudiant » ci-dessous.
        </p>
      </CardContent>
    </Card>
  );
}
