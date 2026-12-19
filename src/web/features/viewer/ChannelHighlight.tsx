import {createContext, useState, type ReactNode} from "react";

export const ChannelHighlight = createContext<{
  id?: string;
  show: (id?: string) => void;
}>({show: () => {}});

// Scope transient highlights to this viewer, outside the acquisition and project stores.
export function ChannelHighlightProvider({children}: {children: ReactNode}) {
  const [id, show] = useState<string>();
  return <ChannelHighlight.Provider value={{id,show}}>{children}</ChannelHighlight.Provider>;
}
