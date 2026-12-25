"use client";
import MatchDetail from "../components/MatchDetail.jsx";
import MatchesPage from "./MatchesPage.jsx";

// As PlayerPage.jsx: a match's own page always draws its detail, and brings its code; the calendar keeps its smaller
// entry point.
export default function MatchPage() {
  return <MatchesPage Detail={MatchDetail} />;
}
