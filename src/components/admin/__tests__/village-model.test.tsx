import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { VillageModel } from "../village-model";
const render = (house: boolean, floors: number, variant = 0) =>
  renderToStaticMarkup(<VillageModel house={house} floors={floors} variant={variant} wide={false} />);
it("세 단독주택의 지붕을 구분하고 일반 건물은 평지붕으로 그린다", () => {
  const houses = [0, 1, 2].map((i) => render(true, 2, i));
  expect(new Set(houses).size).toBe(3);
  for (const house of houses) expect(house).toContain("<polyline");
  expect(render(false, 2)).not.toContain("<polyline");
});
it("잘못된 층수와 과도한 층수에 안전한 범위를 적용한다", () => {
  expect(render(false, Infinity)).toBe(render(false, 3));
  expect(render(true, 0)).toBe(render(true, 1));
  expect(render(false, 1e8)).toBe(render(false, 12));
});
it("모형마다 다른 SVG 식별자를 사용한다", () => {
  const html = renderToStaticMarkup(
    <>
      {[0, 1].map((i) => (
        <VillageModel key={i} house={false} wide floors={3} variant={0} />
      ))}
    </>,
  );
  expect(new Set(html.match(/id="[^"]+"/g)).size).toBe(4);
});
