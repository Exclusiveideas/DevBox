const draw = (path: string) =>
  function Icon() {
    return (
      <svg className="icon" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square">
        <path d={path} />
      </svg>
    );
  };

export const Play = draw("M6 4l9 6-9 6z");
export const Stop = draw("M5 5h10v10H5z");
export const Pen = draw("M4 16l1-4 8-8 3 3-8 8z");
export const Plus = draw("M10 4v12M4 10h12");
export const Upload = draw("M10 13V4M6 7.5L10 3.5l4 4M4 13v3.5h12V13");
export const Close = draw("M5.5 5.5l9 9M14.5 5.5l-9 9");
export const Down = draw("M5 8l5 5 5-5");
export const Right = draw("M8 5l5 5-5 5");
export const More = draw("M4.5 10h.01M10 10h.01M15.5 10h.01");
export const FilesIcon = draw("M3 5h5l2 2h7v9H3z");
export const CodeIcon = draw("M7 5l-5 5 5 5M13 5l5 5-5 5");
export const BoxIcon = draw("M16 8V4H4v12h12v-4M11 10h7");
export const Look = draw("M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4");
export const Trash = draw("M4 6h12M8 6V4h4v2M5.5 6l.7 10.5h7.6L14.5 6");
export const Download = draw("M10 3.5V13M6 9.5l4 4 4-4M4 13v3.5h12V13");
export const Copy = draw("M7 7h9v9H7zM13 7V4H4v9h3");
export const People = draw("M7.5 9.5a3 3 0 100-6 3 3 0 000 6zM2 16.5c0-3 2.4-4.5 5.5-4.5s5.5 1.5 5.5 4.5M13 4a3 3 0 010 5.2M15 12.4c1.9.6 3 2 3 4.1");
export const Pause = draw("M7 5v10M13 5v10");
export const Clock = draw("M10 17a7 7 0 100-14 7 7 0 000 14zM10 6v4l3 2");
export const Branch = draw("M6 7v6M6 7a2 2 0 100-4 2 2 0 000 4zM6 17a2 2 0 100-4 2 2 0 000 4zM14 7a2 2 0 100-4 2 2 0 000 4zM14 7c0 4-8 2-8 6");
