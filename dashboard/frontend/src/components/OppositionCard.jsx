"use client";
import React from "react";
import dynamic from "next/dynamic";
import { Skeleton } from "./UI.jsx";
// Fetch layout rules with the surrounding view to avoid a second style request.
import "./OppositionAnalysis.module.css";

// Keep the game plan in one shared chunk across both match and club views.
const OppositionCard = dynamic(() => import("./OppositionAnalysis.jsx"), {
  loading: () => <Skeleton lines={5} />,
});
export default OppositionCard;
