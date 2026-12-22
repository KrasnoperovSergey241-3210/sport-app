import pytest

from apps.assessments.scoring import restq_score

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)


def test_s8_restq_uniform_answers():
    answers = {str(i): 3 for i in range(1, 78)}
    result = restq_score(answers)
    assert result["total_stress"] == 3.0
    assert result["total_recovery"] == 3.0
    assert result["balance"] == 0.0
    assert result["blocks"]["OS"] == 3.0
    assert result["blocks"]["OV"] == 3.0
    assert result["blocks"]["SS"] == 3.0
    assert result["blocks"]["SV"] == 3.0


def test_s8_restq_reversed_items():
    answers = {str(i): 3 for i in range(1, 78)}
    answers["36"] = 6
    answers["46"] = 6
    result = restq_score(answers)
    assert result["scales"]["12"]["sum"] == 6
    assert result["scales"]["12"]["mean"] == 1.5


def test_s8_restq_varied_answers_match_expected():
    answers = {str(i): (i % 7) for i in range(1, 78)}
    result = restq_score(answers)
    assert result["total_stress"] == pytest.approx(2.73, abs=0.01)
    assert result["total_recovery"] == pytest.approx(3.42, abs=0.01)
    assert result["balance"] == pytest.approx(0.69, abs=0.01)