import Professional from "./professional.model.js";
import Session from "../sessions/session.model.js";
import ApiError from "../../utils/ApiError.js";
import Review from "../reviews/review.model.js";
import { openSlots } from "./slots.js";
import { busyTimes } from "../google/google.service.js";
import Certificate from "./certificate.model.js";
import { escapeRegex } from "../../utils/escapeRegex.js";
import { paging } from "../../utils/paging.js";
import { certificateFromRequest, certificateSummary, saveCertificate, sendCertificate } from "./certificate.js";

const PUBLIC_USER_FIELDS = "fullName";

// Each professional's pending and confirmed sessions that have not ended yet
async function takenTimes(professionalIds) {
    const sessions = await Session.find({
        professional: { $in: professionalIds },
        active: true,
        // a session that started up to a day ago may still be running
        scheduledAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    }).select("professional scheduledAt durationMinutes");

    const byProfessional = new Map();
    for (const session of sessions) {
        const key = session.professional.toString();
        if (!byProfessional.has(key)) byProfessional.set(key, []);
        byProfessional.get(key).push(session);
    }
    return byProfessional;
}

// The directory never waits long on one professional's calendar: a slow
// lookup carries on and fills the cache for the next load, and booking
// still checks the calendar.
const DIRECTORY_BUSY_WAIT_MS = 3000;
const quickBusyTimes = (professional) => Promise.race([
    busyTimes(professional),
    new Promise((resolve) => setTimeout(resolve, DIRECTORY_BUSY_WAIT_MS, []).unref()),
]);

// Public directory. Only approved profiles are ever returned.
async function listProfessionals(req, res) {
    const { q, type, specialty, language, sort, limit } = req.filters;
    const filter = { status: "approved", type: type || { $in: ["therapist", "peer"] } };
    if (specialty) filter.specialties = specialty;
    if (language) filter.languages = language;

    let professionals = await Professional.find(filter)
        .select("-institution -institutionStatus -meetingLink -reviewNote")
        .populate("user", PUBLIC_USER_FIELDS)
        .lean();

    // Name lives on the user document, so free-text search runs after the join.
    // Fine for a directory of hundreds; move to a search index beyond that.
    if (q) {
        const pattern = new RegExp(escapeRegex(q), "i");
        professionals = professionals.filter((p) =>
            pattern.test(p.user?.fullName || "") ||
            pattern.test(p.location || "") ||
            p.specialties.some((s) => pattern.test(s))
        );
    }

    // Same rules as the profile page, so "Next free" is a time it offers
    const [taken, busy] = await Promise.all([
        takenTimes(professionals.map((p) => p._id)),
        Promise.all(professionals.map(quickBusyTimes)),
    ]);
    professionals.forEach((professional, i) => {
        const slots = openSlots(professional, taken.get(professional._id.toString()), new Date(), busy[i]);
        professional.nextAvailable = slots[0] || null;
        delete professional.calendarConnected;
    });

    const sorters = {
        soonest: (a, b) => (a.nextAvailable?.getTime() ?? Infinity) - (b.nextAvailable?.getTime() ?? Infinity),
        price: (a, b) => a.rate.amount - b.rate.amount,
        experience: (a, b) => (b.yearsExperience || 0) - (a.yearsExperience || 0),
        rating: (a, b) => b.ratingAverage - a.ratingAverage || b.ratingCount - a.ratingCount,
    };
    professionals.sort(sorters[sort]);

    const { page, pages, skip } = paging(professionals.length, req.filters.page, limit);
    res.json({ items: professionals.slice(skip, skip + limit), total: professionals.length, page, pages });
}

async function getProfessional(req, res) {
    const professional = await Professional.findOne({ _id: req.params.id, status: "approved", type: { $ne: "institution" } })
        .populate("user", PUBLIC_USER_FIELDS)
        .populate("institution", "organisationName status")
        .lean();
    if (!professional) throw ApiError.notFound("Professional");

    // Only show an institution the professional has actually joined
    if (professional.institutionStatus !== "active" || professional.institution?.status !== "approved") {
        delete professional.institution;
    }
    delete professional.institutionStatus;
    delete professional.meetingLink;
    delete professional.reviewNote;

    const [taken, busy] = await Promise.all([takenTimes([professional._id]), busyTimes(professional)]);
    professional.slots = openSlots(professional, taken.get(professional._id.toString()), new Date(), busy);
    professional.nextAvailable = professional.slots[0] || null;
    // Needed above to read their calendar; nobody else needs to know they linked one
    delete professional.calendarConnected;
    res.json(professional);
}

// Reviews are shown without names: people should be able to be honest about
// therapy without the world knowing they had it. Shown only while the profile
// is: once someone leaves the directory, what clients wrote about them does too.
async function getReviews(req, res) {
    const listed = await Professional.exists({ _id: req.params.id, status: "approved", type: { $ne: "institution" } });
    if (!listed) throw ApiError.notFound("Professional");

    const reviews = await Review.find({ professional: req.params.id })
        .sort({ createdAt: -1 })
        .limit(30)
        .select("rating comment createdAt");
    res.json(reviews);
}

// Lists of filter options for the directory, taken from what is actually on
// offer: the same profiles the directory lists, so no option leads nowhere.
async function getFilters(req, res) {
    const listed = { status: "approved", type: { $in: ["therapist", "peer"] } };
    const [specialties, languages] = await Promise.all([
        Professional.distinct("specialties", listed),
        Professional.distinct("languages", listed),
    ]);
    res.json({ specialties: specialties.sort(), languages: languages.sort() });
}

async function getMyProfile(req, res) {
    const professional = await Professional.findOne({ user: req.user._id })
        .select("+licenseNumber")
        .populate("institution", "organisationName");
    if (!professional) return res.json(null);
    const certificate = await Certificate.findOne({ professional: professional._id });
    res.json({ ...professional.toJSON(), certificate: certificateSummary(certificate) || null });
}

// A therapist or peer counsellor sends the certificate that verifies them,
// or a better copy, while their application is waiting or needs changes.
async function uploadCertificate(req, res) {
    const professional = await Professional.findOne({ user: req.user._id });
    if (!professional) throw ApiError.notFound("Application");
    if (professional.type === "institution") throw ApiError.badRequest("Institutions don't need to upload a certificate");
    if (professional.status === "approved") {
        throw ApiError.conflict("Your certificate was checked when you were approved. To change it, contact the Healing Hive team");
    }
    const certificate = await saveCertificate(professional._id, certificateFromRequest(req));
    // Sent back for changes, often for this very file: a new one goes back
    // to the team, the same as re-sending the application does.
    if (professional.status === "rejected") {
        professional.status = "pending";
        professional.reviewNote = undefined;
        await professional.save();
    }
    res.json(certificate);
}

async function downloadMyCertificate(req, res) {
    const professional = await Professional.findOne({ user: req.user._id });
    if (!professional) throw ApiError.notFound("Certificate");
    await sendCertificate(res, professional._id);
}

// Creates the application, or updates it while it is waiting or was rejected.
async function apply(req, res) {
    let professional = await Professional.findOne({ user: req.user._id }).select("+licenseNumber");
    if (professional?.status === "approved") {
        throw ApiError.conflict("Your profile is already approved. Edit it from your dashboard");
    }

    if (!professional) professional = new Professional({ user: req.user._id });
    Object.assign(professional, req.body, { status: "pending", reviewNote: undefined });
    await professional.save();

    if (req.user.accountType !== "professional") {
        req.user.accountType = "professional";
        await req.user.save();
    }
    res.status(201).json(professional);
}

// Accept an institution's invitation, or (accept: false) decline it or leave.
async function answerInvitation(req, res) {
    const professional = await Professional.findOne({ user: req.user._id });
    if (!professional?.institution) throw ApiError.notFound("Invitation");

    if (req.body.accept) {
        professional.institutionStatus = "active";
    } else {
        professional.institution = undefined;
        professional.institutionStatus = undefined;
    }
    await professional.save();
    res.json(await professional.populate("institution", "organisationName"));
}

async function updateMyProfile(req, res) {
    const professional = await Professional.findOne({ user: req.user._id });
    if (!professional) throw ApiError.notFound("Profile");
    Object.assign(professional, req.body);
    await professional.save();
    res.json(professional);
}

export default {
    listProfessionals,
    getProfessional,
    getReviews,
    answerInvitation,
    getFilters,
    getMyProfile,
    uploadCertificate,
    downloadMyCertificate,
    apply,
    updateMyProfile
}
