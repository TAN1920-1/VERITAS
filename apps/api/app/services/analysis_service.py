import json
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field

from app.services.ast_analyzer import analyze_python_code
from app.services.context_reducer import compact_ast_summary, relevant_code_context
from app.services.llm_service import llm
from app.services.prompt_loader import load_prompt_template, render_prompt


class ConceptSchema(BaseModel):
    name: str
    functions: List[str] = Field(default_factory=list)
    line_range: str = ""
    explanation: str = ""


class ConceptExtractionOutput(BaseModel):
    artifact_summary: str
    concepts: List[ConceptSchema] = Field(default_factory=list)


def _validate_concepts(data: Dict[str, Any], ast_dict: Dict[str, Any], source: str) -> None:
    """Reject concept labels that cite symbols or source ranges that do not exist."""
    symbols = {
        str(item.get("name"))
        for item in (ast_dict.get("functions", []) + ast_dict.get("classes", []))
        if item.get("name")
    }
    symbols.update(
        str(method)
        for item in ast_dict.get("classes", [])
        for method in item.get("methods", [])
    )
    line_count = max(len(source.splitlines()), 1)
    for item in data.get("concepts", []):
        for name in item.get("functions", []) or []:
            if name not in symbols:
                raise ValueError(f"Concept refers to unknown function or method: {name}")
        line_range = (item.get("line_range") or "").strip()
        if line_range:
            import re
            match = re.fullmatch(r"\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?", line_range)
            if not match:
                raise ValueError("Concept line range is malformed")
            start, end = int(match.group(1)), int(match.group(2) or match.group(1))
            if start < 1 or end < start or end > line_count:
                raise ValueError("Concept line range is outside the source file")


def _baseline_summary(ast_dict: Dict[str, Any]) -> str:
    """Deterministic, human-readable summary derived only from the AST."""
    parts: List[str] = []
    if ast_dict.get("functions"):
        parts.append(f"{len(ast_dict['functions'])} function(s)")
    if ast_dict.get("classes"):
        parts.append(f"{len(ast_dict['classes'])} class(es)")
    if ast_dict.get("loops"):
        parts.append(f"{len(ast_dict['loops'])} loop(s)")
    if ast_dict.get("conditionals"):
        parts.append(f"{len(ast_dict['conditionals'])} conditional(s)")
    concepts = ast_dict.get("concepts") or []
    if concepts:
        parts.append("concepts: " + ", ".join(concepts[:6]))
    if not parts:
        parts.append("a single script block")
    return "Static analysis detected " + "; ".join(parts) + "."


def _baseline_concepts(ast_dict: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Rule-based concept extraction so analysis never depends on an LLM."""
    concepts: List[Dict[str, Any]] = []
    for fn in ast_dict.get("functions", [])[:8]:
        concepts.append(
            {
                "name": f"{fn['name']} — function behaviour",
                "functions": [fn["name"]],
                "line_range": f"{fn['start_line']}-{fn['end_line']}",
                "explanation": f"Static analysis identified the logic of `{fn['name']}`; its parameters are {fn.get('parameters') or 'none'}.",
            }
        )
    for cls in ast_dict.get("classes", [])[:4]:
        concepts.append(
            {
                "name": f"{cls['name']} — class structure",
                "functions": cls.get("methods", []),
                "line_range": f"{cls['start_line']}-{cls['end_line']}",
                "explanation": f"Class `{cls['name']}` with methods {cls.get('methods') or 'none'}.",
            }
        )
    for label in ast_dict.get("concepts", [])[:6]:
        concepts.append(
            {
                "name": label,
                "functions": [],
                "line_range": "",
                "explanation": f"Detected {label} construct in the submission.",
            }
        )
    return concepts[:12]


async def _try_enhance_concepts(
    explanation: str,
    ast_dict: Dict[str, Any],
    source_code: str,
    demo_sample_key: Optional[str],
    cloud_consent: bool = False,
) -> Optional[Dict[str, Any]]:
    prompt = load_prompt_template("concept_extraction", "v1")
    user_prompt = render_prompt(
        prompt["user_template"],
        explanation=explanation,
        ast_summary=json.dumps(compact_ast_summary(ast_dict), indent=2),
        numbered_code=relevant_code_context(source_code, ast_dict),
    )
    result = await llm.enhance_json(
        system_prompt=prompt["system"],
        user_prompt=user_prompt,
        response_schema=ConceptExtractionOutput,
        demo_sample_key=demo_sample_key,
        cache_task_key="concept_extraction",
        task_type="concept_extraction",
        complexity="simple",
        sensitive_data=True,
        cloud_consent=cloud_consent,
        validator=lambda data: _validate_concepts(data, ast_dict, source_code),
    )
    if result is None:
        return None
    data, source = result
    data["_source"] = source
    return data


async def run_submission_analysis(
    source_code: str,
    explanation: str,
    demo_sample_key: Optional[str] = None,
    cloud_consent: bool = False,
) -> Dict[str, Any]:
    """Analyze a submission. Always returns a usable result, LLM or not.

    The AST analysis and a deterministic concept baseline are computed first; an
    optional LLM enhancement may then refine the concepts and summary. Failure of
    the enhancement never prevents the workflow from continuing.
    """
    ast_summary = analyze_python_code(source_code)
    ast_dict = ast_summary.model_dump()

    if not ast_summary.valid_syntax:
        return {
            "analysis_status": "syntax_error",
            "artifact_summary": ast_dict,
            "identified_concepts": [],
            "ai_summary": f"Python syntax error prevented full analysis: {ast_summary.syntax_error}",
            "llm_source": "ast_only",
        }

    concepts = _baseline_concepts(ast_dict)
    summary = _baseline_summary(ast_dict)
    llm_source = "ast_only"

    enhanced = await _try_enhance_concepts(
        explanation, ast_dict, source_code, demo_sample_key, cloud_consent
    )
    if enhanced is not None:
        llm_source = enhanced.pop("_source", "live")
        if enhanced.get("concepts"):
            concepts = enhanced["concepts"]
        if enhanced.get("artifact_summary"):
            summary = enhanced["artifact_summary"]

    return {
        "analysis_status": "completed",
        "artifact_summary": ast_dict,
        "identified_concepts": concepts,
        "ai_summary": summary,
        "llm_source": llm_source,
    }
