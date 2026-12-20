import type { IconDefinition } from "@fortawesome/free-solid-svg-icons";

export function FontAwesomeIcon({ icon }: { icon: IconDefinition }) {
  const [width, height, , , paths] = icon.icon;
  return (
    <svg
      class="svg-inline--fa"
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      width={`${width / height}em`}
      height="1em"
      fill="currentColor"
    >
      {Array.isArray(paths) ? (
        paths.map((path) => <path key={path} d={path} />)
      ) : (
        <path d={paths} />
      )}
    </svg>
  );
}
