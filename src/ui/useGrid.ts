/** The open scene's grid, for distances; undefined while there's none, or on a map that isn't for fights. */
import { useEffect, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { type Grid, readGrid } from "../obr/distance";
import { inOwlbear } from "../obr/env";
import { useScene } from "./sceneStore";

export function useGrid(): Grid | undefined {
  const { ready } = useScene();
  const [grid, setGrid] = useState<Grid>();
  useEffect(() => {
    if (!ready || !inOwlbear) return setGrid(undefined);
    let alive = true;
    const read = () => void readGrid().then((g) => alive && setGrid(g));
    read();
    const stop = OBR.scene.grid.onChange(read);
    return () => {
      alive = false;
      stop();
    };
  }, [ready]);
  return grid;
}
