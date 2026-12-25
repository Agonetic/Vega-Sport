"use client";
import ClubScoutProfile from "../components/ClubScoutProfile.jsx";
import ClubsPage from "./ClubsPage.jsx";

// As PlayerPage.jsx: a club's own page always draws its profile, and brings its code; the directory keeps its smaller
// entry point.
export default function ClubPage() {
  return <ClubsPage Profile={ClubScoutProfile} />;
}
