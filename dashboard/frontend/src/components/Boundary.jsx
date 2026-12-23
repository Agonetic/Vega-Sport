"use client";
import { Component } from "react";

/** Keeps the page when a part of it fails, its code that did not load included: `fallback` takes the part's place. */
export default class Boundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed
      ? (this.props.fallback ?? null)
      : this.props.children;
  }
}
