import { Navigate, Route, Routes } from "react-router-dom";

import Layout from "./components/Layout";
import Activity from "./pages/Activity";
import Agents from "./pages/Agents";
import Employers from "./pages/Employers";
import JobDetail from "./pages/JobDetail";
import Jobs from "./pages/Jobs";
import Pipeline from "./pages/Pipeline";
import Outbox from "./pages/Outbox";
import Profile from "./pages/Profile";
import ResumeBuilder from "./pages/ResumeBuilder";
import Settings from "./pages/Settings";
import ResumeReview from "./pages/ResumeReview";
import Shortlist from "./pages/Shortlist";
import TailoredResume from "./pages/TailoredResume";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Pipeline />} />
        <Route path="shortlist" element={<Shortlist />} />
        <Route path="builder" element={<ResumeBuilder />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="jobs/:id" element={<JobDetail />} />
        <Route path="jobs/:id/resume" element={<TailoredResume />} />
        <Route path="resumes" element={<ResumeReview />} />
        <Route path="outbox" element={<Outbox />} />
        <Route path="activity" element={<Activity />} />
        <Route path="agents" element={<Agents />} />
        <Route path="settings" element={<Settings />} />
        <Route path="profile" element={<Profile />} />
        <Route path="employers" element={<Employers />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
